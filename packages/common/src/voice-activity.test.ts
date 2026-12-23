import {expect, it} from 'vitest';

import {createSpeechDetector} from './voice-activity.ts';

it('keeps a thinking pause and quiet continuation before detecting the end', () => {
  const detect = createSpeechDetector();
  const pause = new Int16Array(960);
  const speech = new Int16Array(960).fill(1000);
  const quiet = new Int16Array(960).fill(300);
  const frames = [
    ...Array.from({length: 30}, () => pause),
    speech,
    speech,
    speech,
    ...Array.from({length: 20}, () => pause),
    quiet,
    ...Array.from({length: 24}, () => pause),
  ];

  expect(frames.findIndex(frame => detect(frame) === 'ended')).toBe(frames.length - 1);
});

it('keeps silent recordings and isolated clicks below the submission threshold', () => {
  const detect = createSpeechDetector();
  const quiet = new Int16Array(960).fill(100);

  for (let frame = 0; frame < 750; frame++) {
    expect(detect(frame % 100 === 10 ? new Int16Array(960).fill(3000) : quiet)).toBe(
      'waiting',
    );
  }
});
