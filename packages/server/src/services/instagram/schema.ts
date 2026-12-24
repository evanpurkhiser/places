import {z} from 'zod';

import {instagramCaptureConfig, instagramConfig} from '../../config/instagram.ts';
import type {CaptureCatalog} from '../tagging.ts';

import {transcriptSegments} from './transcribing.ts';

export {captureCatalog, type CaptureCatalog, assignableTags} from '../tagging.ts';

const captureMedia = z.discriminatedUnion('kind', [
  z.object({
    id: z.string(),
    kind: z.literal('image'),
    image: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/),
  }),
  z.object({
    id: z.string(),
    kind: z.literal('video'),
    durationSeconds: z.number().positive(),
    transcript: transcriptSegments,
  }),
]);

export const captureContent = z.strictObject({
  caption: z.string().max(30000),
  location: z.string().max(1000).nullable().default(null),
  media: z.array(captureMedia),
});

export type CaptureContent = z.input<typeof captureContent>;

export const captureOptions = instagramCaptureConfig.extend({
  excludedTags: instagramConfig.shape.excludedTags,
  excludedNamespaces: instagramConfig.shape.excludedNamespaces,
  requiredNamespaces: instagramConfig.shape.requiredNamespaces,
});

export type CaptureOptions = z.input<typeof captureOptions>;
export type ParsedCaptureOptions = z.output<typeof captureOptions>;

/**
 * Build a structured-output schema restricted to the assignable tag names.
 */
export function captureOutput(tags: CaptureCatalog['tags']) {
  // An empty catalog still permits extracting untagged places.
  const assignments =
    tags.length > 0
      ? z.array(z.enum(tags.map(item => item.name)))
      : z.array(z.string()).max(0);

  const capturedPlace = z.strictObject({
    googlePlaceId: z.string().min(1),
    tags: assignments,
    description: z
      .string()
      .min(1)
      .describe("A concise summary of the creator's recommendation for this place."),
    evidence: z
      .string()
      .min(1)
      .describe(
        'Concise supporting caption/transcript excerpt or visual evidence, with a media ID and video timestamp when available.',
      ),
    matchReason: z
      .string()
      .min(1)
      .describe(
        'Evidence connecting the recommended place to this Google Maps candidate and branch.',
      ),
  });

  const skippedPlace = z.strictObject({
    name: z.string().min(1),
    reason: z.string().min(1),
  });

  return z.strictObject({
    description: z
      .string()
      .min(1)
      .describe('A short, standalone summary of the post as a whole.'),
    places: z.array(capturedPlace).max(50),
    unresolved: z.array(skippedPlace).max(50),
  });
}
