import {voiceFrameSamples} from '@places/common/voice-audio';
import {expect, it, vi} from 'vitest';

it('posts the partial batch before acknowledging a drain and stops processing', async () => {
  const messages: Array<Int16Array | 'drained'> = [];
  const port = {
    postMessage: (data: Int16Array | 'drained') => messages.push(structuredClone(data)),
    onmessage: (_event: {data: string}) => {},
  };

  class AudioWorkletProcessor {
    port = port;
  }

  const registerProcessor = vi.fn();
  vi.stubGlobal('AudioWorkletProcessor', AudioWorkletProcessor);
  vi.stubGlobal('registerProcessor', registerProcessor);

  try {
    const {default: VoiceProcessor} = await import('./worklet.ts');
    expect(registerProcessor).toHaveBeenCalledWith('voice', VoiceProcessor);

    const processor = new VoiceProcessor();
    const samples = new Float32Array(voiceFrameSamples).fill(0.5);
    processor.process([[samples]]);
    processor.process([[new Float32Array([-2, 2])]]);
    port.onmessage({data: 'drain'});
    expect(processor.process([[samples]])).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }

  expect(messages).toEqual([
    new Int16Array(voiceFrameSamples).fill(16_383),
    new Int16Array([-32_767, 32_767]),
    'drained',
  ]);
});
