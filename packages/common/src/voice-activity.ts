// The audio worklet emits 40 ms frames of mono PCM16.
export function createSpeechDetector() {
  let speaking = 0;
  let silence = 0;

  return (data: Int16Array) => {
    const energy = data.reduce((sum, sample) => sum + sample * sample, 0);

    // Require a clear onset, then keep quieter syllables and hesitations.
    const threshold = speaking >= 120 ? 240 : 600;

    if (Math.sqrt(energy / data.length) > threshold) {
      speaking += 40;
      silence = 0;
    } else {
      silence += 40;

      if (speaking < 120 && silence >= 160) {
        speaking = 0;
      }
    }

    if (speaking < 120) {
      return 'waiting';
    }

    return silence >= 960 ? 'ended' : 'active';
  };
}
