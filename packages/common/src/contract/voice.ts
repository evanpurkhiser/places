import {z} from 'zod';

const maxOpusPacketBytes = 1275;

export const voicePhaseTimeoutMs = 12000;
export const voiceQueryLimit = 4096;

/**
 * The applied map filter and the location used to resolve `@ref`.
 * The browser sends a fresh snapshot on submission because the location
 * can change while the user speaks.
 */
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

/**
 * JSON controls for one recording. Send `start` to initialize transcription,
 * wait for `ready` before streaming audio, then send `submit` after the last
 * frame. Closing the socket cancels pending work.
 */
export const voiceRequest = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('start'), context: voiceContext}),
  z.strictObject({type: z.literal('submit'), context: voiceContext}),
]);

export type VoiceRequest = z.infer<typeof voiceRequest>;

const audioFrame = z
  .instanceof(ArrayBuffer)
  .refine(data => data.byteLength > 0 && data.byteLength <= maxOpusPacketBytes)
  .transform(data => ({type: 'audio' as const, data}));

const jsonMessage = z.string().transform((text, ctx): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }

    ctx.addIssue({code: 'custom', message: 'Invalid JSON'});
    return z.NEVER;
  }
});

/**
 * Decodes browser WebSocket messages into start, audio, or submit events.
 * Each binary message carries one raw mono Opus packet.
 * Only binary messages can produce an audio event.
 */
export const voiceClientMessage = z.union([audioFrame, jsonMessage.pipe(voiceRequest)]);

const query = z.string().min(1).max(voiceQueryLimit);

/**
 * Server updates for one recording. Each transcript replaces the previous
 * text and makes the displayed draft stale. Only `result` applies a filter
 * to the map. An `error` ends the search and preserves the applied filter.
 */
export const voiceResponse = z.discriminatedUnion('type', [
  z.strictObject({type: z.literal('ready')}),
  z.strictObject({type: z.literal('transcript'), text: z.string()}),
  z.strictObject({
    type: z.literal('draft'),
    /**
     * The transcript changed while this draft was being generated.
     */
    stale: z.boolean(),
    /**
     * Explicit spoken approval triggers the same submission as tapping Stop.
     */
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
  const json = jsonMessage.safeParse(data);
  return json.success ? schema.safeParse(json.data).data : undefined;
}
