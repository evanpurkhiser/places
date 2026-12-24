import {voiceFrameBytes, voiceSampleRate} from '@places/common/voice-audio';
import OpusScript from 'opusscript';

/**
 * Decodes one recording's Opus packets in order and groups the samples into
 * 40 ms PCM frames for speech detection.
 */
export function createOpusDecoder() {
  const decoder = new OpusScript(voiceSampleRate, 1, OpusScript.Application.VOIP);
  let pending = new Uint8Array(voiceFrameBytes);
  let offset = 0;

  function takeFrame() {
    const frame = pending.buffer;
    pending = new Uint8Array(voiceFrameBytes);
    offset = 0;
    return frame;
  }

  /**
   * Decode the next packet. An empty array means a frame is still filling.
   * An invalid packet returns `null`.
   */
  function decode(data: ArrayBuffer) {
    let pcm: Buffer;

    try {
      pcm = decoder.decode(Buffer.from(data));
    } catch {
      return null;
    }

    const frames: ArrayBuffer[] = [];

    while (pcm.length) {
      const length = Math.min(voiceFrameBytes - offset, pcm.length);
      pending.set(pcm.subarray(0, length), offset);
      pcm = pcm.subarray(length);
      offset += length;

      if (offset === voiceFrameBytes) {
        frames.push(takeFrame());
      }
    }

    return frames;
  }

  /**
   * Return the last partial frame padded with silence, if one remains.
   */
  function flush() {
    return offset ? takeFrame() : undefined;
  }

  /**
   * Release the native decoder once after submission or cancellation.
   */
  function close() {
    decoder.delete();
  }

  return {decode, flush, close};
}
