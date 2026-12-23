import {upgradeWebSocket} from '@hono/node-server';
import {
  voiceDurationMs,
  voicePhaseTimeoutMs,
  voiceRequest,
  voiceFrameBytes,
  voiceFrameLimit,
  parseVoiceMessage,
} from '@places/common/contract/voice';
import {asc, eq} from 'drizzle-orm';
import {Hono} from 'hono';
import type {WSEvents} from 'hono/ws';

import type {RequestContext} from '../context.ts';
import {tags} from '../db/schema.ts';
import {createContext} from '../filter-engine/context.ts';
import {createVoiceSearch} from '../services/voice.ts';

// The socket can span audio activation, recording, manual submission and processing.
const sessionTimeoutMs = voiceDurationMs + 3 * voicePhaseTimeoutMs + 5000;

function voiceSession(context: RequestContext, names: string[]): WSEvents {
  let session: ReturnType<typeof createVoiceSearch> | undefined;
  let frames = 0;
  let phase: 'initial' | 'connecting' | 'recording' | 'submitted' = 'initial';
  let timer: NodeJS.Timeout;

  return {
    onOpen(_, browser) {
      timer = setTimeout(() => browser.close(1008), sessionTimeoutMs);
    },
    onMessage({data}, browser) {
      if (typeof data === 'string') {
        const request = parseVoiceMessage(voiceRequest, data);

        if (request?.type === 'start' && phase === 'initial') {
          phase = 'connecting';
          session = createVoiceSearch(
            context.config.openai.key,
            names,
            createContext(context.db, context.google),
            request.context,
            message => {
              browser.send(JSON.stringify(message));

              if (message.type === 'ready') {
                phase = 'recording';
              } else if (message.type === 'result' || message.type === 'error') {
                browser.close();
              }
            },
          );
          return;
        }

        if (request?.type === 'submit' && phase === 'recording' && session) {
          phase = 'submitted';
          session.submit(request.context);
          return;
        }

        browser.close(1008);
        return;
      }

      if (
        phase !== 'recording' ||
        !session ||
        data instanceof Blob ||
        data.byteLength !== voiceFrameBytes ||
        ++frames > voiceFrameLimit
      ) {
        browser.close(1008);
        return;
      }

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
