import {voiceSampleRate} from '@places/common/voice-audio';

const microsecondsPerSecond = 1_000_000;

const config = {
  codec: 'opus',
  sampleRate: voiceSampleRate,
  numberOfChannels: 1,
  bitrate: 24_000,
};

export async function requireOpus() {
  const supported =
    typeof AudioEncoder !== 'undefined' &&
    typeof AudioData !== 'undefined' &&
    (await AudioEncoder.isConfigSupported(config)
      .then(result => result.supported)
      .catch(() => false));

  if (!supported) {
    throw new Error('Voice search requires a browser that supports Opus encoding.');
  }
}

export function createOpusEncoder(
  signal: AbortSignal,
  send: (packet: Uint8Array<ArrayBuffer>) => void,
  fail: (error: unknown) => void,
) {
  let timestamp = 0;
  const encoder = new AudioEncoder({
    error: fail,
    output(chunk) {
      const packet = new Uint8Array(chunk.byteLength);
      chunk.copyTo(packet);
      send(packet);
    },
  });

  signal.addEventListener(
    'abort',
    () => {
      if (encoder.state !== 'closed') {
        encoder.close();
      }
    },
    {once: true},
  );

  encoder.configure(config);

  /**
   * Queue mono PCM samples in capture order. Opus packets arrive via `send`.
   */
  function encode(data: Int16Array<ArrayBuffer>) {
    let frame: AudioData | undefined;

    try {
      frame = new AudioData({
        format: 's16',
        sampleRate: voiceSampleRate,
        numberOfChannels: config.numberOfChannels,
        numberOfFrames: data.length,
        timestamp,
        data,
      });
      timestamp += (data.length * microsecondsPerSecond) / voiceSampleRate;
      encoder.encode(frame);
    } catch (error) {
      fail(error);
    } finally {
      frame?.close();
    }
  }

  /**
   * Wait for all queued packets to reach `send` before submitting.
   */
  function flush() {
    return encoder.flush();
  }

  return {encode, flush};
}
