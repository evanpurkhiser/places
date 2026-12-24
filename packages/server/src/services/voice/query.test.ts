import OpenAI from 'openai';
import {expect, it, vi} from 'vitest';

import {createQueryGenerator, runQueryTool} from './query.ts';

function context() {
  function tagExists(name: string) {
    return Promise.resolve(name === 'type.cafe');
  }

  return {now: Date.now(), tagExists, resolvePoint: vi.fn()};
}

it('validates styled alternatives at two distinct instants', async () => {
  const query = 'tag[type.cafe] (open[@now] OR open[in:1h]{color:red})';
  expect(
    await runQueryTool(JSON.stringify({query, immediateConfirmation: false}), context()),
  ).toEqual({
    type: 'result',
    immediateConfirmation: false,
    query,
  });
});

it.each(['{', '{"query":2}', '{"query":"abc","extra":true}'])(
  'reports malformed tool arguments %s',
  async input => {
    expect(await runQueryTool(input, context())).toEqual({
      type: 'diagnostic',
      message: expect.any(String),
    });
  },
);

it('rejects unsupported requests', async () => {
  expect(
    await runQueryTool('{"query":null,"immediateConfirmation":false}', context()),
  ).toEqual({
    type: 'error',
    message: expect.any(String),
  });
});

function setup(...answers: string[]) {
  const fetch = vi.fn((_url: RequestInfo | URL, _options?: RequestInit) => {
    const response = Response.json({
      status: 'completed',
      output: [
        {
          type: 'function_call',
          name: 'validate_query',
          arguments: JSON.stringify({
            query: answers.shift(),
            immediateConfirmation: false,
          }),
          call_id: 'call1',
        },
      ],
    });
    return Promise.resolve(response);
  });
  const client = new OpenAI({apiKey: 'test', fetch});
  const activeTags = new Set(['type.cafe']);
  const resolvePoint = vi.fn().mockResolvedValue({longitude: -73.985, latitude: 40.72});
  const generate = createQueryGenerator(client, {activeTags, resolvePoint});
  return {fetch, generate, resolvePoint};
}

it.each([
  'open[6pm, until:2am]',
  'open[@now, for:745h]',
  'open[@now+1h]',
  'tag[missing]',
  'location[radius(@ref, 1mi)]',
])('repairs invalid filters using validation feedback for %s', async invalid => {
  const query = 'tag[type.cafe] open[@now]';
  const {fetch, generate} = setup(invalid, query);
  expect(
    await generate(
      {transcript: 'open now', currentQuery: 'tag[type.cafe]'},
      new AbortController().signal,
      'final',
    ),
  ).toEqual({type: 'result', query, immediateConfirmation: false});
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).input.at(-1)).toMatchObject({
    type: 'function_call_output',
    call_id: 'call1',
    output: expect.stringContaining('diagnostic'),
  });
});

it.each([
  ['draft', 1],
  ['final', 5],
] as const)('bounds %s validation attempts', async (mode, count) => {
  const {fetch, generate} = setup(...Array.from({length: count}, () => 'tag[missing]'));
  expect(
    await generate(
      {transcript: 'cafes', currentQuery: ''},
      new AbortController().signal,
      mode,
    ),
  ).toMatchObject({type: 'error', message: expect.stringContaining('Unknown tag')});
  expect(fetch).toHaveBeenCalledTimes(count);
});

it('validates named locations with the session point resolver', async () => {
  const query = 'tag[type.cafe] location[radius("East Village", 1mi)]';
  const {generate, resolvePoint} = setup(query);
  const result = await generate(
    {transcript: 'cafes near East Village', currentQuery: ''},
    new AbortController().signal,
    'draft',
  );

  expect(resolvePoint).toHaveBeenCalledWith('East Village');
  expect(result).toMatchObject({type: 'result', query});
});

it('resolves the reference locally and sends only its availability', async () => {
  const query = 'location[radius(@ref, 1mi)]';
  const {fetch, generate} = setup(query);
  expect(
    await generate(
      {
        transcript: 'near me',
        currentQuery: '',
        referencePoint: {longitude: -73.985, latitude: 40.72},
      },
      new AbortController().signal,
      'final',
    ),
  ).toEqual({type: 'result', query, immediateConfirmation: false});
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).input).toEqual([
    {
      role: 'user',
      content: JSON.stringify({
        currentQuery: '',
        hasReferenceLocation: true,
        transcript: 'near me',
      }),
    },
  ]);
});

it('keeps the draft separate from the applied query and instructions', async () => {
  const {fetch, generate} = setup('tag[type.cafe]');
  const currentQuery = 'tag[type.restaurant]';
  const previousDraft = 'tag[type.cafe] open[@now]';
  const transcript = 'cafes, remove the hours filter';
  await generate(
    {currentQuery, transcript, previousDraft},
    new AbortController().signal,
    'draft',
  );
  const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
  expect(JSON.parse(request.input[0].content)).toEqual({
    currentQuery,
    previousDraft,
    transcript,
    hasReferenceLocation: false,
  });
});

it('sends the voice instructions, reference data and tool field descriptions to Luna', async () => {
  const {fetch, generate} = setup('tag[type.cafe]');
  await generate(
    {transcript: 'cafes', currentQuery: ''},
    new AbortController().signal,
    'draft',
  );
  const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
  expect(request.instructions).toContain('# Places voice search');
  expect(request.instructions).toContain('Whitespace between filters means AND');
  expect(request.instructions).toContain('["type.cafe"]');
  expect(request.tools[0].strict).toBe(true);
  expect(request.tools[0].parameters.properties).toMatchObject({
    query: {description: expect.stringContaining('null')},
    immediateConfirmation: {description: expect.stringContaining('explicitly')},
  });
});
