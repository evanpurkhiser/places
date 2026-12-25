import {z} from 'zod';

import {captureConfig, taggingConfig} from './tagging.ts';

export const instagramCaptureConfig = captureConfig.extend({
  maxTurns: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(12)
    .describe(
      'Maximum model turns in a capture run, including turns used to request tools.',
    ),
});

export const instagramConfig = taggingConfig
  .extend({capture: instagramCaptureConfig})
  .describe('Instagram capture settings, tagging rules, and automatic tags.');
