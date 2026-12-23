// Require three energetic 40 ms frames, allowing brief gaps between syllables.
export function createSpeechDetector() {
  let speech = 0;
  let quiet = 0;

  return (data: Int16Array) => {
    const energy = data.reduce((sum, sample) => sum + sample * sample, 0);

    if (Math.sqrt(energy / data.length) > 600) {
      speech++;
      quiet = 0;
    } else if (++quiet >= 4) {
      speech = 0;
    }

    return speech >= 3;
  };
}
