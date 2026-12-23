import {voiceFrameSamples} from '@places/common/voice-audio';
import {expect, it} from 'vitest';

import {createSpeechDetector} from './activity.ts';

const quiet = new Int16Array(voiceFrameSamples).fill(100);
const speech = new Int16Array(voiceFrameSamples).fill(1000);

it('accepts speech after a pause with short gaps between syllables', () => {
  const detector = createSpeechDetector();
  const frames = [quiet, speech, quiet, speech, quiet, speech];

  frames.forEach(detector.append);
  expect(detector.getActivity()).toBe('speaking');
});

it('rejects silence and isolated clicks', () => {
  const detector = createSpeechDetector();

  for (let frame = 0; frame < 750; frame++) {
    detector.append(frame % 100 === 10 ? speech : quiet);
    expect(detector.getActivity()).toBe('silent');
  }
});

it('distinguishes pauses from initial silence and tracks resumed speech', () => {
  const detector = createSpeechDetector();
  expect(detector.getActivity()).toBe('silent');

  [speech, speech].forEach(detector.append);
  expect(detector.getActivity()).toBe('silent');

  [speech, quiet, quiet, quiet].forEach(detector.append);
  expect(detector.getActivity()).toBe('speaking');

  [quiet, speech, speech].forEach(detector.append);
  expect(detector.getActivity()).toBe('paused');

  detector.append(speech);
  expect(detector.getActivity()).toBe('speaking');
});
