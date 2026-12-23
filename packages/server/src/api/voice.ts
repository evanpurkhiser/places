import {upgradeWebSocket} from '@hono/node-server';
import {
  voicePhaseTimeoutMs,
  voiceClientMessage,
  type VoiceContext,
  type VoiceResponse,
} from '@places/common/contract/voice';
import {asc, eq} from 'drizzle-orm';
import {Hono} from 'hono';
import type {WSContext, WSEvents} from 'hono/ws';

import type {RequestContext} from '../context.ts';
import {tags} from '../db/schema.ts';
import {createContext} from '../filter-engine/context.ts';
import {createVoiceSearch, type VoiceQueryContext} from '../services/voice/index.ts';
import {createOpusDecoder} from '../services/voice/opus.ts';

const policyViolation = 1008;

/**
 * Owns the browser WebSocket for one recording. The client sends a start
 * message, waits for ready, streams Opus packets, then submits once.
 * Closing the socket releases the decoder and cancels pending search work.
 */
function voiceSession(key: string, context: VoiceQueryContext): WSEvents {
  let session: ReturnType<typeof start> | undefined;
  let phase: 'initial' | 'connecting' | 'recording' | 'submitted' = 'initial';
  let timer: NodeJS.Timeout;

  function start(browser: WSContext, initial: VoiceContext) {
    function send(message: VoiceResponse) {
      browser.send(JSON.stringify(message));

      if (message.type === 'ready') {
        phase = 'recording';
        timer.refresh();
      } else if (message.type === 'result' || message.type === 'error') {
        browser.close();
      }
    }

    const decoder = createOpusDecoder();
    const search = createVoiceSearch(key, context, initial, send);

    function append(data: ArrayBuffer) {
      const frames = decoder.decode(data);

      if (!frames) {
        browser.close(policyViolation);
        return;
      }

      frames.forEach(search.append);
    }

    function submit(value: VoiceContext) {
      const last = decoder.flush();

      if (last) {
        search.append(last);
      }

      search.submit(value);
    }

    function close() {
      decoder.close();
      search.close();
    }

    return {append, submit, close};
  }

  const onOpen: WSEvents['onOpen'] = (_, browser) => {
    timer = setTimeout(() => browser.close(policyViolation), voicePhaseTimeoutMs);
  };

  const onMessage: WSEvents['onMessage'] = ({data}, browser) => {
    const message = voiceClientMessage.safeParse(data).data;

    if (phase === 'initial' && message?.type === 'start') {
      phase = 'connecting';
      timer.refresh();
      session = start(browser, message.context);
      return;
    }

    if (phase !== 'recording' || !session || !message || message.type === 'start') {
      browser.close(policyViolation);
      return;
    }

    timer.refresh();

    if (message.type === 'audio') {
      session.append(message.data);
      return;
    }

    phase = 'submitted';
    session.submit(message.context);
  };

  function onClose() {
    clearTimeout(timer);
    session?.close();
  }

  return {onOpen, onMessage, onClose};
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

  const {resolvePoint} = createContext(c.var.db, c.var.google);
  const activeTags = new Set(active.map(tag => tag.name));
  const events = voiceSession(c.var.config.openai.key, {activeTags, resolvePoint});

  return await upgradeWebSocket(c, events);
});
