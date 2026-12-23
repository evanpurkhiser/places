import {upgradeWebSocket} from '@hono/node-server';
import {
  voiceSubmission,
  voiceFrameBytes,
  voiceFrameLimit,
  parseVoiceMessage,
} from '@places/common/contract/voice';
import {createSpeechDetector} from '@places/common/voice-activity';
import {asc, eq} from 'drizzle-orm';
import {Hono} from 'hono';
import type {WSEvents} from 'hono/ws';

import type {RequestContext} from '../context.ts';
import {tags} from '../db/schema.ts';
import {createContext} from '../filter-engine/context.ts';
import {createVoiceSearch} from '../services/voice.ts';

function voiceSession(context: RequestContext, names: string[]): WSEvents {
  let session: ReturnType<typeof createVoiceSearch> | undefined;
  const detect = createSpeechDetector();
  let heardSpeech = false;
  let frames = 0;
  let submitted = false;
  let ready = false;
  let timer: NodeJS.Timeout;

  return {
    onOpen(_, browser) {
      timer = setTimeout(() => browser.close(1008), 45000);
      session = createVoiceSearch(
        context.config.openai.key,
        names,
        createContext(context.db, context.google),
        message => {
          browser.send(JSON.stringify(message));

          if ('ready' in message) {
            ready = true;
          } else {
            browser.close();
          }
        },
      );
    },
    onMessage({data}, browser) {
      if (!session || !ready || submitted) {
        browser.close(1008);
        return;
      }

      if (typeof data === 'string') {
        const submission = parseVoiceMessage(voiceSubmission, data);

        if (!submission || !heardSpeech) {
          const error = submission
            ? 'No speech detected. Try again.'
            : 'Invalid search context.';
          browser.send(JSON.stringify({error}));
          browser.close();
          return;
        }

        submitted = true;
        session.submit(submission);
        return;
      }

      if (
        data instanceof Blob ||
        data.byteLength !== voiceFrameBytes ||
        ++frames > voiceFrameLimit
      ) {
        browser.close(1008);
        return;
      }

      heardSpeech ||= detect(new Int16Array(data)) !== 'waiting';
      session.append(data);
    },
    onClose() {
      clearTimeout(timer);
      session?.close();
    },
  };
}

export const voiceApi = new Hono<{Variables: RequestContext}>();
voiceApi.get('/', async c => {
  const origin = URL.parse(c.req.header('origin') ?? '');

  if (!origin || origin.host !== c.req.header('host')) {
    return c.body(null, 403);
  }

  const active = await c.var.db
    .select({name: tags.name})
    .from(tags)
    .where(eq(tags.archived, false))
    .orderBy(asc(tags.name));

  return await upgradeWebSocket(
    c,
    voiceSession(
      c.var,
      active.map(tag => tag.name),
    ),
  );
});
