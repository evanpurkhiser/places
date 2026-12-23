import {
  parseVoiceMessage,
  voiceDurationMs,
  voiceFrameLimit,
  voiceResponse,
  voiceSampleRate,
  type VoiceSubmission,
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

function listen(socket: WebSocket, signal: AbortSignal, onReady: () => void) {
  return new Promise<string>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    socket.onclose = () => reject(new Error('Voice connection closed. Try again.'));
    socket.onmessage = event => {
      const message =
        typeof event.data === 'string' && parseVoiceMessage(voiceResponse, event.data);

      if (!message) {
        reject(new Error('Invalid voice response.'));
        return;
      }

      if ('ready' in message) {
        onReady();
      } else if ('error' in message) {
        reject(new Error(message.error));
      } else {
        resolve(message.query);
      }
    };
  });
}

interface RecordingOptions {
  onState: (state: RecordingState) => void;
  submission: () => VoiceSubmission;
}

export function createRecording({onState, submission}: RecordingOptions) {
  const controller = new AbortController();
  const {signal} = controller;
  const context = new AudioContext({sampleRate: voiceSampleRate});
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
        12000,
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
    const socket = new WebSocket('/api/voice');

    try {
      const release = () => {
        if (!node.port.onmessage) {
          return;
        }

        input.release();
        node.port.onmessage = null;
        node.disconnect();
      };

      function limit() {
        release();
        update('full');
      }

      const audio = streamAudio(
        node,
        socket,
        () => {
          update('recording');
          timeout = window.setTimeout(limit, voiceDurationMs);
        },
        limit,
      );

      finish = () => {
        finish = undefined;
        release();
        audio.submit(submission());
        update('processing');
      };

      return await listen(socket, signal, audio.ready);
    } finally {
      node.port.onmessage = null;
      socket.close();
    }
  }

  async function start() {
    const cancelled = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    });

    try {
      return await Promise.race([capture(), cancelled]);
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

function streamAudio(
  node: AudioWorkletNode,
  socket: WebSocket,
  onStart: () => void,
  onLimit: () => void,
) {
  const pending: Array<Int16Array<ArrayBuffer>> = [];
  let ready = false;
  let frames = 0;
  let submission: VoiceSubmission | undefined;

  node.port.onmessage = ({data}: MessageEvent<Int16Array<ArrayBuffer>>) => {
    frames++;

    if (frames === 1) {
      onStart();
    }

    if (ready) {
      socket.send(data);
    } else {
      pending.push(data);
    }

    if (frames === voiceFrameLimit) {
      onLimit();
    }
  };

  return {
    ready() {
      ready = true;
      pending.forEach(frame => socket.send(frame));
      pending.length = 0;

      if (submission) {
        socket.send(JSON.stringify(submission));
      }
    },
    submit(value: VoiceSubmission) {
      submission = value;

      if (ready) {
        socket.send(JSON.stringify(submission));
      }
    },
  };
}
