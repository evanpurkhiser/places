import {
  voicePhaseTimeoutMs,
  type VoiceContext,
  type VoiceProgress,
} from '@places/common/contract/voice';
import {voiceSampleRate} from '@places/common/voice-audio';

import {requireOpus} from './encoder.ts';
import {requestMicrophone} from './microphone.ts';
import {openVoiceTransport} from './transport.ts';
import workletUrl from './worklet.ts?worker&url';

export type RecordingState = CaptureState['phase'];

interface RecordingOptions {
  onState: (state: RecordingState) => void;
  onProgress: (event: VoiceProgress) => void;
  getContext: () => VoiceContext;
}

type CaptureState =
  | {phase: 'starting' | 'loading' | 'processing'}
  | {phase: 'loading' | 'activating' | 'recording'; drain: () => void};

const phaseErrors = {
  starting: 'Microphone timed out. Check site permissions and try again.',
  loading: 'Audio setup timed out. Try again.',
  activating: 'Audio did not start. Tap the microphone to try again.',
  processing: 'Voice search timed out. Try again.',
};

/**
 * Own the microphone and worklet for one search. Stop drains captured
 * samples before submission. Cancellation releases everything immediately.
 */
export function createRecording(options: RecordingOptions) {
  const {onState, getContext, onProgress} = options;
  const controller = new AbortController();
  const {signal} = controller;
  const context = new AudioContext({sampleRate: voiceSampleRate});
  let state: CaptureState = {phase: 'starting'};
  let timeout: number;

  function update(next: CaptureState) {
    state = next;
    const {phase} = next;
    window.clearTimeout(timeout);
    onState(phase);

    if (phase !== 'recording') {
      timeout = window.setTimeout(
        () => controller.abort(new Error(phaseErrors[phase])),
        voicePhaseTimeoutMs,
      );
    }
  }

  /**
   * Retry audio activation from a user gesture when the browser suspends it.
   */
  function resume() {
    void context.resume().catch(() => {
      const message = 'Could not start audio. Tap the microphone to try again.';
      controller.abort(new Error(message));
    });
  }

  function handleProgress(event: VoiceProgress) {
    onProgress(event);

    if (event.type === 'draft' && event.immediateConfirmation && !event.stale) {
      stop();
    }
  }

  async function openMicrophone() {
    update({phase: 'starting'});
    const input = await requestMicrophone(signal, resume, () => {
      controller.abort(new Error('Microphone disconnected. Try again.'));
    });
    signal.throwIfAborted();

    update({phase: 'loading'});
    return input;
  }

  async function capture() {
    const [input] = await Promise.all([
      openMicrophone(),
      context.audioWorklet.addModule(workletUrl),
      requireOpus(),
    ]);
    signal.throwIfAborted();

    const node = new AudioWorkletNode(context, 'voice', {numberOfOutputs: 0});

    function disconnect() {
      node.onprocessorerror = null;
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    }

    signal.addEventListener('abort', disconnect, {once: true});

    context.createMediaStreamSource(input.stream).connect(node);
    const audio = openVoiceTransport(signal, getContext, handleProgress);
    node.onprocessorerror = () =>
      controller.abort(new Error('Audio processing failed. Try again.'));

    node.port.onmessage = ({data}: MessageEvent<Int16Array<ArrayBuffer> | 'drained'>) => {
      if (data === 'drained') {
        signal.removeEventListener('abort', disconnect);
        disconnect();
        audio.submit();
        return;
      }

      if (state.phase === 'activating' || state.phase === 'loading') {
        update({phase: 'recording', drain});
      }

      audio.append(data);
    };

    function drain() {
      // The port orders the drain acknowledgement after all queued samples.
      node.port.postMessage('drain');
      input.release();
    }

    if (context.state === 'suspended') {
      update({phase: 'activating', drain});
    } else {
      state = {phase: 'loading', drain};
    }

    return audio.result;
  }

  /**
   * Call once from the microphone tap. Resolves with the validated query
   * and releases audio resources on success, failure or cancellation.
   */
  async function start() {
    const aborted = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    });

    try {
      return await Promise.race([capture(), aborted]);
    } finally {
      window.clearTimeout(timeout);
      controller.abort();
      void context.close();
    }
  }

  /**
   * Release the microphone and submit once queued audio has drained.
   */
  function stop() {
    if (!('drain' in state) || signal.aborted) {
      return;
    }

    const {drain} = state;
    update({phase: 'processing'});
    drain();
  }

  /**
   * Abort capture and reject the pending search without applying a draft.
   */
  function cancel() {
    controller.abort();
  }

  return {start, resume, cancel, stop};
}
