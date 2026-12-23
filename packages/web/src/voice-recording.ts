import {
  parseVoiceMessage,
  voiceDurationMs,
  voiceFrameLimit,
  voiceResponse,
  voiceSampleRate,
  type VoiceSubmission,
} from '@places/common/contract/voice';
import {createSpeechDetector} from '@places/common/voice-activity';

import {requestMicrophone} from './microphone.ts';
import workletUrl from './voice-worklet.js?url&no-inline';

export type RecordingState = 'starting' | 'activating' | 'recording' | 'processing';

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
  isHolding: () => boolean;
  submission: () => VoiceSubmission;
}

export function createRecording({onState, isHolding, submission}: RecordingOptions) {
  const controller = new AbortController();
  const {signal} = controller;
  const context = new AudioContext({sampleRate: voiceSampleRate});
  let finish: (() => void) | undefined = () => controller.abort();
  let timeout: number;

  function update(state: RecordingState) {
    window.clearTimeout(timeout);
    onState(state);
    const errors = {
      starting: 'Microphone timed out. Check site permissions and try again.',
      activating: 'Audio did not start. Tap the microphone to try again.',
      processing: 'Voice search timed out. Try again.',
    };

    if (state === 'recording') {
      timeout = window.setTimeout(() => finish?.(), voiceDurationMs);
    } else {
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

    update('activating');
    await context.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();

    const node = new AudioWorkletNode(context, 'voice', {numberOfOutputs: 0});
    context.createMediaStreamSource(input.stream).connect(node);
    const socket = new WebSocket('/api/voice');

    try {
      const audio = streamAudio(
        node,
        socket,
        () => update('recording'),
        isHolding,
        () => finish?.(),
      );

      finish = () => {
        finish = undefined;
        input.release();
        node.port.onmessage = null;
        node.disconnect();

        if (!audio.finish(submission())) {
          controller.abort(new Error('No speech detected. Try again.'));
          return;
        }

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
  isHolding: () => boolean,
  stop: () => void,
) {
  const pending: Array<Int16Array<ArrayBuffer>> = [];
  const detect = createSpeechDetector();
  let ready = false;
  let frames = 0;
  let heardSpeech = false;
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

    const activity = detect(data);
    heardSpeech = activity !== 'waiting';

    if (frames === voiceFrameLimit || (activity === 'ended' && !isHolding())) {
      stop();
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
    finish(value: VoiceSubmission) {
      if (!heardSpeech) {
        return false;
      }

      submission = value;

      if (ready) {
        socket.send(JSON.stringify(submission));
      }

      return true;
    },
  };
}
