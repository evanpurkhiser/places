import {vi} from 'vitest';

import {createRecording} from './recording.ts';

export function mockRecording() {
  const result = Promise.withResolvers<string>();
  const session = {
    start: vi.fn(() => result.promise),
    stop: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
  };
  vi.mocked(createRecording).mockReturnValueOnce(session);
  return {result, session};
}
