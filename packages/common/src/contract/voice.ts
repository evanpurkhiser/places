import {z} from 'zod';

export const voiceSampleRate = 24000;
export const voiceFrameBytes = 960 * Int16Array.BYTES_PER_ELEMENT;
export const voicePhaseTimeoutMs = 12000;
export const voiceDurationMs = 30000;

export const voiceFrameLimit =
  ((voiceDurationMs / 1000) * voiceSampleRate * Int16Array.BYTES_PER_ELEMENT) /
  voiceFrameBytes;

export const voiceQueryLimit = 4096;

export const voiceSubmission = z.strictObject({
  currentQuery: z.string().trim().max(voiceQueryLimit),
  referencePoint: z
    .strictObject({
      longitude: z.number().min(-180).max(180),
      latitude: z.number().min(-90).max(90),
    })
    .optional(),
});

export type VoiceSubmission = z.infer<typeof voiceSubmission>;

export const voiceResponse = z.union([
  z.strictObject({ready: z.literal(true)}),
  z.strictObject({query: z.string().min(1)}),
  z.strictObject({error: z.string()}),
]);

export type VoiceResponse = z.infer<typeof voiceResponse>;

export function parseVoiceMessage<T>(schema: z.ZodType<T>, data: string) {
  try {
    return schema.safeParse(JSON.parse(data)).data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
}
