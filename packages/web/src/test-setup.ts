import '@testing-library/jest-dom/vitest';

import type {TestingLibraryMatchers} from '@testing-library/jest-dom/matchers';
import {cleanup} from '@testing-library/react';
import {MotionGlobalConfig} from 'motion/react';
import {afterEach, beforeEach} from 'vitest';

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  cleanup();
  MotionGlobalConfig.skipAnimations = false;
});

declare module 'vitest' {
  interface Matchers<R, T> extends TestingLibraryMatchers<T, R> {}
}
