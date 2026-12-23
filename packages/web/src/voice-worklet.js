// Realtime expects 24 kHz mono PCM16. Batch 40 ms of render frames per message.
class VoiceProcessor extends AudioWorkletProcessor {
  samples = new Int16Array(960);
  offset = 0;

  process([input]) {
    for (const sample of input[0] ?? []) {
      this.samples[this.offset++] = Math.max(-1, Math.min(1, sample)) * 32767;

      if (this.offset === this.samples.length) {
        this.port.postMessage(this.samples);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('voice', VoiceProcessor);
