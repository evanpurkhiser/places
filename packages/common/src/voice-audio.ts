// The browser and server group mono PCM16 samples into the same frames.
export const voiceSampleRate = 24_000;
const frameDurationMs = 40;
export const voiceFrameSamples = (voiceSampleRate * frameDurationMs) / 1000;
export const voiceFrameBytes = voiceFrameSamples * Int16Array.BYTES_PER_ELEMENT;
