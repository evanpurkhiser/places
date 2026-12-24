import {
  parseVoiceMessage,
  voiceQueryLimit,
  type VoiceContext,
  type VoiceResult,
} from '@places/common/contract/voice';
import {formatQueryReference} from '@places/common/filter-docs';
import {SearchError} from '@places/common/search';
import type OpenAI from 'openai';
import {zodResponsesFunction} from 'openai/helpers/zod';
import type {
  ResponseCreateParamsNonStreaming,
  ResponseInput,
} from 'openai/resources/responses/responses';
import {z} from 'zod';

import {readFile} from 'node:fs/promises';

import type {Context} from '../../filter-engine/context.ts';
import {placeFilterEngine, validatePlaceQuery} from '../../filter-engine/index.ts';

const maxValidationAttempts = 5;
const toolCallOverheadTokens = 256;

const args = z.strictObject({
  query: z
    .string()
    .max(voiceQueryLimit)
    .nullable()
    .describe(
      'The complete Places expression to apply, or null if the spoken request is unclear or cannot be expressed.',
    ),
  immediateConfirmation: z
    .boolean()
    .describe(
      'True only when the speaker explicitly approves submitting this search at the end of the transcript. Use false when unsure.',
    ),
});

const validateQuery = zodResponsesFunction({
  name: 'validate_query',
  description:
    'Validate one complete Places query against the parser, tags and locations.',
  parameters: args,
});

const instructions = await readFile(new URL('./query.md', import.meta.url), 'utf8');
const language = formatQueryReference(placeFilterEngine.describe());

type GeneratedQuery =
  | {type: 'result'; query: string; immediateConfirmation: boolean}
  | Extract<VoiceResult, {type: 'error'}>;

type ToolResult = GeneratedQuery | {type: 'diagnostic'; message: string};

/**
 * Checks a model tool call against the Places query language without running
 * a search. A diagnostic lets the model repair the call. An empty query ends
 * the attempt when the model cannot express the request.
 */
export async function runQueryTool(input: string, context: Context): Promise<ToolResult> {
  const parsed = parseVoiceMessage(args, input);

  if (!parsed) {
    return {
      type: 'diagnostic',
      message: 'Expected a query string or null and a boolean immediateConfirmation.',
    };
  }

  const query = parsed.query?.trim();

  if (!query) {
    return {type: 'error', message: 'Could not build a search. Try rephrasing.'};
  }

  try {
    await validatePlaceQuery(query, context);
    return {type: 'result', query, immediateConfirmation: parsed.immediateConfirmation};
  } catch (error) {
    if (!(error instanceof SearchError)) {
      throw error;
    }

    return {type: 'diagnostic', message: error.message};
  }
}

export interface VoiceQueryContext {
  readonly activeTags: ReadonlySet<string>;
  readonly resolvePoint: Context['resolvePoint'];
}

interface VoiceQueryInput extends VoiceContext {
  transcript: string;
  previousDraft?: string;
}

function getSystemPrompt(context: VoiceQueryContext) {
  return [
    instructions.trim(),
    '## Query language',
    language,
    '## Active tags',
    JSON.stringify([...context.activeTags]),
  ].join('\n\n');
}

/**
 * Builds the prompt and validator from the same set of active tags for one
 * recording. Each request uses the full transcript and resolves locations
 * on the server.
 */
export function createQueryGenerator(client: OpenAI, context: VoiceQueryContext) {
  const prompt = getSystemPrompt(context);

  /**
   * Generate a validated filter from the full transcript. Each call starts a
   * fresh request and uses the previous draft as a hint. Drafts get one
   * attempt. Final requests can retry with validation feedback.
   */
  return async function generate(
    input: VoiceQueryInput,
    signal: AbortSignal,
    mode: 'draft' | 'final',
  ): Promise<GeneratedQuery> {
    const {currentQuery, referencePoint, transcript, previousDraft} = input;

    const filters: Context = {
      resolvePoint: context.resolvePoint,
      now: Date.now(),
      referencePoint,
      tagExists: name => Promise.resolve(context.activeTags.has(name)),
    };
    const text = JSON.stringify({
      currentQuery,
      hasReferenceLocation: Boolean(referencePoint),
      previousDraft,
      transcript,
    });
    const messages: ResponseInput = [{role: 'user', content: text}];
    const request: ResponseCreateParamsNonStreaming = {
      model: 'gpt-6-luna',
      instructions: prompt,
      input: messages,
      tools: [validateQuery],
      tool_choice: 'required',
      parallel_tool_calls: false,
      reasoning: {effort: 'none'},
      max_output_tokens: voiceQueryLimit + toolCallOverheadTokens,
      store: false,
    };
    const attempts = mode === 'final' ? maxValidationAttempts : 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      signal.throwIfAborted();
      const response = await client.responses.create(request, {signal});
      signal.throwIfAborted();

      const calls = response.output.filter(item => item.type === 'function_call');
      const [call] = calls;

      if (
        response.status !== 'completed' ||
        calls.length !== 1 ||
        call?.name !== validateQuery.name
      ) {
        break;
      }

      const result = await runQueryTool(call.arguments, filters);

      if (result.type !== 'diagnostic') {
        return result;
      }

      if (attempt === attempts) {
        return {type: 'error', message: result.message};
      }

      messages.push(call, {
        type: 'function_call_output',
        call_id: call.call_id,
        output: JSON.stringify(result),
      });
    }

    return {type: 'error', message: 'Could not build a search. Try rephrasing.'};
  };
}
