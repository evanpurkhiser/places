import type {z} from 'zod';

import {captureConfig, taggingConfig} from './tagging.ts';

export const googleTaggingConfig = taggingConfig.extend({
  capture: captureConfig.extend({
    // The 60-second job budget also covers the Google Places lookup.
    timeoutMs: captureConfig.shape.timeoutMs.unwrap().max(45000).default(30000),
  }),
});

export type GoogleTaggingConfig = z.output<typeof googleTaggingConfig>;
