const speechRmsThreshold = 600;
const speechFramesRequired = 3;
const quietFramesToPause = 4;

type SpeechActivity = 'silent' | 'speaking' | 'paused';

/**
 * Ignore transcripts until the microphone captures speech and defer spoken
 * confirmation until the speaker pauses. A pause keeps the recording open.
 *
 * Each 40 ms PCM frame contributes one root mean square amplitude reading.
 * Three frames above the energy threshold indicate speech. Four consecutive
 * quiet frames reset the count, allowing brief gaps between syllables.
 */
export function createSpeechDetector() {
  let activity: SpeechActivity = 'silent';
  let speech = 0;
  let quiet = 0;

  /**
   * Feed consecutive frames in capture order, including quiet frames.
   */
  function append(data: Int16Array) {
    const energy = data.reduce((sum, sample) => sum + sample * sample, 0);

    if (Math.sqrt(energy / data.length) > speechRmsThreshold) {
      speech++;
      quiet = 0;
    } else if (++quiet >= quietFramesToPause) {
      speech = 0;
    }

    if (speech >= speechFramesRequired) {
      activity = 'speaking';
    } else if (activity === 'speaking') {
      activity = 'paused';
    }
  }

  /**
   * Silence precedes the first speech. A pause preserves evidence of speech
   * while allowing a spoken confirmation to take effect.
   */
  function getActivity() {
    return activity;
  }

  return {append, getActivity};
}
