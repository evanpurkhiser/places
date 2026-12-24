import {
  parseVoiceMessage,
  voicePhaseTimeoutMs,
  voiceResponse,
  type VoiceContext,
  type VoiceProgress,
  type VoiceRequest,
} from '@places/common/contract/voice';

import {createOpusEncoder} from './encoder.ts';

// About 20 seconds of queued Opus at 24 kbps. Fail the search if the connection falls behind.
const maxBufferedBytes = 64 * 1024;

type VoiceFrame = Uint8Array<ArrayBuffer> | string;

/**
 * Queue Opus packets until the server is ready. The recording owns the
 * abort signal and closes the transport after its result settles.
 */
export function openVoiceTransport(
  signal: AbortSignal,
  getContext: () => VoiceContext,
  onProgress: (event: VoiceProgress) => void,
) {
  const result = Promise.withResolvers<string>();
  const socket = new WebSocket('/api/voice');
  let pending: VoiceFrame[] | undefined = [];
  const deadline = window.setTimeout(
    () => result.reject(new Error('Voice connection timed out. Try again.')),
    voicePhaseTimeoutMs,
  );

  function close() {
    window.clearTimeout(deadline);
    socket.close();
  }

  signal.addEventListener('abort', close, {once: true});

  function send(data: VoiceFrame) {
    if (signal.aborted) {
      return;
    }

    if (pending) {
      pending.push(data);
      return;
    }

    if (socket.bufferedAmount > maxBufferedBytes) {
      result.reject(new Error('Voice connection is too slow. Try again.'));
      return;
    }

    socket.send(data);
  }

  const encoder = createOpusEncoder(signal, send, result.reject);

  socket.onopen = () => {
    if (!signal.aborted) {
      const request: VoiceRequest = {
        type: 'start',
        context: getContext(),
      };
      socket.send(JSON.stringify(request));
    }
  };
  socket.onclose = () => result.reject(new Error('Voice connection closed. Try again.'));
  socket.onmessage = event => {
    if (signal.aborted) {
      return;
    }

    const message =
      typeof event.data === 'string' && parseVoiceMessage(voiceResponse, event.data);

    if (!message) {
      result.reject(new Error('Invalid voice response.'));
      return;
    }

    if (message.type === 'ready') {
      window.clearTimeout(deadline);
      const queued = pending;
      pending = undefined;
      queued?.forEach(send);
    } else if (message.type === 'error') {
      result.reject(new Error(message.message));
    } else if (message.type === 'result') {
      result.resolve(message.query);
    } else {
      onProgress(message);
    }
  };

  /**
   * Snapshot the search context now and send it after the last Opus packet.
   */
  function submit() {
    const request: VoiceRequest = {type: 'submit', context: getContext()};
    void encoder.flush().then(() => send(JSON.stringify(request)), result.reject);
  }

  return {append: encoder.encode, submit, result: result.promise};
}
