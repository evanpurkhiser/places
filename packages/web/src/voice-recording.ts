import {
  parseVoiceMessage,
  voiceDurationMs,
  voiceFrameLimit,
  voicePhaseTimeoutMs,
  voiceResponse,
  voiceSampleRate,
  type VoiceContext,
  type VoiceProgress,
  type VoiceRequest,
} from '@places/common/contract/voice';

import {requestMicrophone} from './microphone.ts';
import workletSource from './voice-worklet.js?raw';

export type RecordingState =
  | 'starting'
  | 'loading'
  | 'activating'
  | 'recording'
  | 'full'
  | 'processing';

interface RecordingOptions {
  onState: (state: RecordingState) => void;
  onProgress: (event: VoiceProgress) => void;
  getContext: () => VoiceContext;
}

export function createRecording({onState, getContext, onProgress}: RecordingOptions) {
  const controller = new AbortController();
  const {signal} = controller;
  const context = new AudioContext({sampleRate: voiceSampleRate});
  const result = Promise.withResolvers<string>();
  let finish: (() => void) | undefined;
  let timeout: number;

  function update(state: RecordingState) {
    window.clearTimeout(timeout);
    onState(state);
    const errors = {
      starting: 'Microphone timed out. Check site permissions and try again.',
      loading: 'Audio setup timed out. Try again.',
      activating: 'Audio did not start. Tap the microphone to try again.',
      full: 'Recording expired. Try again.',
      processing: 'Voice search timed out. Try again.',
    };

    if (state !== 'recording') {
      timeout = window.setTimeout(
        () => controller.abort(new Error(errors[state])),
        voicePhaseTimeoutMs,
      );
    }
  }

  function resume() {
    void context
      .resume()
      .catch(() =>
        controller.abort(
          new Error('Could not start audio. Tap the microphone to try again.'),
        ),
      );
  }

  async function capture() {
    update('starting');
    const input = await requestMicrophone(signal, resume);
    signal.throwIfAborted();

    if (!input) {
      return;
    }

    update('loading');
    // Bundle the processor so microphone startup never waits on an HTTP request.
    const workletUrl = URL.createObjectURL(
      new Blob([workletSource], {type: 'text/javascript'}),
    );
    signal.addEventListener('abort', () => URL.revokeObjectURL(workletUrl), {once: true});
    await context.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();

    if (context.state === 'suspended') {
      update('activating');
    }

    const node = new AudioWorkletNode(context, 'voice', {numberOfOutputs: 0});
    context.createMediaStreamSource(input.stream).connect(node);
    const send = openVoiceSocket(signal, result, getContext, event => {
      onProgress(event);

      if (event.type === 'draft' && event.immediateConfirmation && !event.stale) {
        finish?.();
      }
    });

    const release = () => {
      if (!node.port.onmessage) {
        return;
      }

      input.release();
      node.port.onmessage = null;
      node.disconnect();
    };

    signal.addEventListener('abort', release, {once: true});

    function limit() {
      release();
      update('full');
    }

    let frames = 0;

    node.port.onmessage = ({data}: MessageEvent<Int16Array<ArrayBuffer>>) => {
      frames++;

      if (frames === 1) {
        update('recording');
        timeout = window.setTimeout(limit, voiceDurationMs);
      }

      send(data);

      if (frames === voiceFrameLimit) {
        limit();
      }
    };

    finish = () => {
      finish = undefined;
      release();
      send(
        JSON.stringify({type: 'submit', context: getContext()} satisfies VoiceRequest),
      );
      update('processing');
    };
  }

  async function start() {
    signal.addEventListener('abort', () => result.reject(signal.reason), {once: true});
    void capture().catch(result.reject);

    try {
      return await result.promise;
    } finally {
      window.clearTimeout(timeout);
      finish = undefined;
      controller.abort();
      void context.close();
    }
  }

  return {
    start,
    resume,
    cancel: () => controller.abort(),
    stop() {
      finish?.();
    },
  };
}

type VoiceFrame = Int16Array<ArrayBuffer> | string;

function openVoiceSocket(
  signal: AbortSignal,
  result: PromiseWithResolvers<string>,
  getContext: RecordingOptions['getContext'],
  onProgress: RecordingOptions['onProgress'],
) {
  const socket = new WebSocket('/api/voice');
  const pending: VoiceFrame[] = [];
  let ready = false;
  const deadline = window.setTimeout(
    () => result.reject(new Error('Voice connection timed out. Try again.')),
    voicePhaseTimeoutMs,
  );
  signal.addEventListener('abort', () => window.clearTimeout(deadline), {once: true});

  signal.addEventListener('abort', () => socket.close(), {once: true});

  function send(data: VoiceFrame) {
    if (ready) {
      socket.send(data);
    } else {
      pending.push(data);
    }
  }

  socket.onopen = () => {
    if (!signal.aborted) {
      socket.send(
        JSON.stringify({type: 'start', context: getContext()} satisfies VoiceRequest),
      );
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
      ready = true;
      pending.forEach(send);
      pending.length = 0;
    } else if (message.type === 'error') {
      result.reject(new Error(message.message));
    } else if (message.type === 'result') {
      result.resolve(message.query);
    } else {
      onProgress(message);
    }
  };

  return send;
}
