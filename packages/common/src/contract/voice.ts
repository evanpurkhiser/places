import {z} from 'zod';

export const voiceSampleRate = 24000;
export const voiceFrameBytes = 960 * Int16Array.BYTES_PER_ELEMENT;
export const voicePhaseTimeoutMs = 12000;
export const voiceDurationMs = 30000;

export const voiceFrameLimit =
  ((voiceDurationMs / 1000) * voiceSampleRate * Int16Array.BYTES_PER_ELEMENT) /
  voiceFrameBytes;

export const voiceQueryLimit = 4096;

export const voiceContext = z.strictObject({
  currentQuery: z.string().trim().max(voiceQueryLimit),
  referencePoint: z
    .strictObject({
      longitude: z.number().min(-180).max(180),
      latitude: z.number().min(-90).max(90),
    })
    .optional(),
});

export type VoiceContext = z.infer<typeof voiceContext>;

export const voiceRequest = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('start'), context: voiceContext}),
  z.strictObject({type: z.literal('submit'), context: voiceContext}),
]);

export type VoiceRequest = z.infer<typeof voiceRequest>;

const query = z.string().min(1).max(voiceQueryLimit);

export const voiceResponse = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('ready')}),
  z.strictObject({type: z.literal('transcript'), text: z.string()}),
  z.strictObject({
    type: z.literal('draft'),
    stale: z.boolean(),
    immediateConfirmation: z.boolean().default(false),
    query,
  }),
  z.strictObject({type: z.literal('result'), query}),
  z.strictObject({type: z.literal('error'), message: z.string()}),
]);

export type VoiceResponse = z.infer<typeof voiceResponse>;
export type VoiceResult = Extract<VoiceResponse, {type: 'result' | 'error'}>;
export type VoiceProgress = Extract<VoiceResponse, {type: 'transcript' | 'draft'}>;

export function parseVoiceMessage<T>(schema: z.ZodType<T>, data: string) {
  try {
    return schema.safeParse(JSON.parse(data)).data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
}
