import {voiceFrameBytes, voiceSampleRate} from '@places/common/voice-audio';
import OpusScript from 'opusscript';
import {expect, it} from 'vitest';

import {createOpusDecoder} from './opus.ts';

it('groups 20 ms packets and pads the final half frame once', () => {
  const encoder = new OpusScript(voiceSampleRate, 1, OpusScript.Application.VOIP);
  const decoder = createOpusDecoder();
  try {
    const samples = Int16Array.from({length: 480}, (_, i) =>
      Math.round(8000 * Math.sin(i / 8)),
    );
    const next = () =>
      Uint8Array.from(encoder.encode(Buffer.from(samples.buffer), samples.length)).buffer;
    expect(decoder.decode(next())).toHaveLength(0);
    const [frame] = decoder.decode(next()) ?? [];
    expect(frame.byteLength).toBe(voiceFrameBytes);
    expect(new Int16Array(frame).some(sample => sample > 1000)).toBe(true);
    expect(decoder.decode(next())).toHaveLength(0);
    expect(decoder.flush()?.byteLength).toBe(voiceFrameBytes);
    expect(decoder.flush()).toBeUndefined();
  } finally {
    encoder.delete();
    decoder.close();
  }
});

it('rejects malformed Opus without emitting decoded audio', () => {
  const decoder = createOpusDecoder();

  try {
    expect(decoder.decode(new Uint8Array([3, 0]).buffer)).toBeNull();
    expect(decoder.flush()).toBeUndefined();
  } finally {
    decoder.close();
  }
});
