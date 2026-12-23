import {expect, it} from 'vitest';

import {voiceClickAction} from './VoiceSearch.tsx';

it('starts on click and searches only on a separate stop click', () => {
  expect(voiceClickAction('idle', 'idle')).toBe('start');
  expect(voiceClickAction('recording', 'recording')).toBe('stop');
  expect(voiceClickAction('full', 'full')).toBe('stop');
  expect(voiceClickAction('recording', null)).toBe('stop');
});

it('keeps recording when the first frame arrives during an activation tap', () => {
  expect(voiceClickAction('activating', 'activating')).toBe('resume');
  expect(voiceClickAction('recording', 'activating')).toBe('ignore');
  expect(voiceClickAction('recording', 'starting')).toBe('ignore');
});

it.each(['starting', 'loading', 'processing'] as const)(
  'leaves cancellation to the separate button while %s',
  state => {
    expect(voiceClickAction(state, state)).toBe('ignore');
  },
);
