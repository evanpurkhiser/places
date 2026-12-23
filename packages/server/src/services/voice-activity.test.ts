import {expect, it} from 'vitest';

import {createSpeechDetector} from './voice-activity.ts';

const quiet = new Int16Array(960).fill(100);
const speech = new Int16Array(960).fill(1000);

it('accepts speech after a pause with short gaps between syllables', () => {
  const detect = createSpeechDetector();
  const frames = [quiet, speech, quiet, speech, quiet, speech];

  expect(frames.findIndex(detect)).toBe(5);
});

it('rejects silence and isolated clicks', () => {
  const detect = createSpeechDetector();

  for (let frame = 0; frame < 750; frame++) {
    expect(detect(frame % 100 === 10 ? speech : quiet)).toBe(false);
  }
});
