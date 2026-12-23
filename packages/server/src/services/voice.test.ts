import {parseVoiceMessage, voiceSubmission} from '@places/common/contract/voice';
import {beforeEach, expect, it, vi} from 'vitest';

import {EventEmitter} from 'node:events';

import {createVoiceSearch, runQueryTool} from './voice.ts';

const events = new EventEmitter();
const send = vi.fn();
const close = vi.fn();

vi.mock('openai/realtime/ws', () => ({
  OpenAIRealtimeWS: class {
    socket = events;
    on = events.on.bind(events);
    send = send;
    close = close;
  },
}));

beforeEach(() => {
  events.removeAllListeners();
  vi.clearAllMocks();
});

function context() {
  return {
    now: Date.now(),
    tagExists: (name: string) => Promise.resolve(name === 'type.cafe'),
    resolvePoint: vi.fn(),
  };
}

function setup() {
  const browser = vi.fn();
  const filters = context();
  const search = createVoiceSearch('test', ['type.cafe'], filters, browser);
  events.emit('open');
  events.emit('session.updated');
  return {search, browser, filters};
}

function call(query: string) {
  const item = {
    type: 'function_call',
    call_id: 'call1',
    name: 'validate_query',
    arguments: JSON.stringify({query}),
  };
  events.emit('response.done', {response: {status: 'completed', output: [item]}});
}

it('validates styled alternatives at two distinct instants', async () => {
  const query = 'tag[type.cafe] (open[@now] OR open[in:1h]{color:red})';
  expect(await runQueryTool(JSON.stringify({query}), context())).toEqual({query});
});

it.each(['{', '{"query":2}', '{"query":"abc","extra":true}'])(
  'reports malformed tool arguments %s',
  async input => {
    expect(await runQueryTool(input, context())).toEqual({
      diagnostic: expect.any(String),
    });
  },
);

it('rejects unsupported requests', async () => {
  expect(await runQueryTool('{"query":"UNSUPPORTED"}', context())).toEqual({
    error: expect.any(String),
  });
});

it.each([
  'open[6pm, until:2am]',
  'open[@now, for:745h]',
  'open[@now+1h]',
  'tag[missing]',
  'location[radius(@ref, 1mi)]',
])('requires a validated repair for %s', async invalid => {
  const {browser, search} = setup();
  search.submit({currentQuery: 'tag[type.cafe]'});
  call(invalid);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: 'call1',
        output: expect.stringContaining('diagnostic'),
      },
    }),
  );
  expect(browser.mock.calls).toEqual([[{ready: true}]]);
  const query = 'tag[type.cafe] open[@now]';
  call(query);
  await vi.waitFor(() => expect(browser).toHaveBeenLastCalledWith({query}));
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  ['tag[type.cafe]', {query: 'tag[type.cafe]'}],
  ['tag[missing]', {error: expect.stringContaining('Unknown tag')}],
] as const)('finishes on the fifth validation attempt with %s', async (query, result) => {
  const {search, browser} = setup();
  search.submit({currentQuery: 'tag[type.cafe]'});

  const responses = () =>
    send.mock.calls.filter(([message]) => message.type === 'response.create');

  for (let attempt = 1; attempt < 5; attempt++) {
    call('tag[missing]');
    await vi.waitFor(() => expect(responses()).toHaveLength(attempt + 1));
    expect(browser.mock.calls).toEqual([[{ready: true}]]);
  }

  call(query);
  await vi.waitFor(() => expect(browser).toHaveBeenLastCalledWith(result));
  expect(responses()).toHaveLength(5);
  expect(close).toHaveBeenCalledOnce();
});

it('resolves the map reference without sending coordinates to the model', async () => {
  const {search, browser} = setup();
  search.submit({
    currentQuery: '',
    referencePoint: {longitude: -73.985, latitude: 40.72},
  });
  const query = 'location[radius(@ref, 1mi)]';
  call(query);
  await vi.waitFor(() => expect(browser).toHaveBeenLastCalledWith({query}));
  expect(send).toHaveBeenCalledWith({
    type: 'conversation.item.create',
    item: {
      type: 'message',
      role: 'user',
      content: [
        {
          type: 'input_text',
          text: JSON.stringify({currentQuery: '', hasReferenceLocation: true}),
        },
      ],
    },
  });
});

it('rejects unexpected context and out-of-range locations', () => {
  const invalidPoint =
    '{"currentQuery":"","referencePoint":{"longitude":0,"latitude":100}}';
  expect(
    parseVoiceMessage(voiceSubmission, '{"currentQuery":"abc","role":"system"}'),
  ).toBeUndefined();
  expect(parseVoiceMessage(voiceSubmission, invalidPoint)).toBeUndefined();
  expect(parseVoiceMessage(voiceSubmission, 'bad json')).toBeUndefined();
});
