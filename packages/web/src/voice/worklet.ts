import {voiceFrameSamples} from '@places/common/voice-audio';

const pcm16Max = 32_767;

// These globals exist only inside an AudioWorkletGlobalScope.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare function registerProcessor(name: string, processor: typeof VoiceProcessor): void;

// Batch 40 ms of mono PCM16 for the Opus encoder.
export default class VoiceProcessor extends AudioWorkletProcessor {
  samples = new Int16Array(voiceFrameSamples);
  offset = 0;
  drained = false;

  constructor() {
    super();
    this.port.onmessage = ({data}) => {
      if (data !== 'drain' || this.drained) {
        return;
      }

      this.drained = true;

      if (this.offset) {
        this.port.postMessage(this.samples.slice(0, this.offset));
      }

      this.port.postMessage('drained');
    };
  }

  process(inputs: Float32Array[][]) {
    if (this.drained) {
      return false;
    }

    for (const sample of inputs[0]?.[0] ?? []) {
      this.samples[this.offset++] = Math.max(-1, Math.min(1, sample)) * pcm16Max;

      if (this.offset === this.samples.length) {
        this.port.postMessage(this.samples);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('voice', VoiceProcessor);
