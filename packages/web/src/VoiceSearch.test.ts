import {expect, it} from 'vitest';

import {voiceClickAction} from './VoiceSearch.tsx';

it('resumes audio when permission arrives between pointerdown and click', () => {
  expect(voiceClickAction('activating', 'idle', 1)).toBe('resume');
});

it('keeps recording when the first frame arrives during an activation tap', () => {
  expect(voiceClickAction('recording', 'activating', 1)).toBe('ignore');
  expect(voiceClickAction('recording', 'activating', 0)).toBe('ignore');
  expect(voiceClickAction('recording', 'idle', 0)).toBe('ignore');
  expect(voiceClickAction('recording', null, 0)).toBe('stop');
});
