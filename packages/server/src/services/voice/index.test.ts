import {parseVoiceMessage, voiceContext} from '@places/common/contract/voice';
import {voiceFrameSamples} from '@places/common/voice-audio';
import {beforeEach, expect, it, vi} from 'vitest';

import {EventEmitter} from 'node:events';

import {createVoiceSearch} from './index.ts';

vi.mock('./query.ts', () => ({
  createQueryGenerator: () => () =>
    Promise.resolve({
      type: 'result',
      query: 'tag[type.cafe]',
      immediateConfirmation: true,
    }),
}));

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

function setup() {
  const browser = vi.fn();
  const context = {activeTags: new Set(['type.cafe']), resolvePoint: vi.fn()};
  const search = createVoiceSearch('test', context, {currentQuery: ''}, browser);
  events.emit('open');
  events.emit('session.updated');
  return {search, browser};
}

it('rejects unexpected context and out-of-range locations', () => {
  const invalidPoint =
    '{"currentQuery":"","referencePoint":{"longitude":0,"latitude":100}}';
  expect(
    parseVoiceMessage(voiceContext, '{"currentQuery":"abc","role":"system"}'),
  ).toBeUndefined();
  expect(parseVoiceMessage(voiceContext, invalidPoint)).toBeUndefined();
  expect(parseVoiceMessage(voiceContext, 'bad json')).toBeUndefined();
});

it('rejects silence even when the service guesses a transcript', () => {
  const {search, browser} = setup();
  search.append(new Int16Array(voiceFrameSamples).buffer);
  events.emit('conversation.item.input_audio_transcription.delta', {delta: 'cafes'});
  search.submit({currentQuery: ''});
  expect(browser.mock.calls).toEqual([
    [{type: 'ready'}],
    [{type: 'error', message: expect.stringContaining('No speech')}],
  ]);
  expect(close).toHaveBeenCalledOnce();
});

it('streams text until manual submission and rejects an empty final transcript', async () => {
  const {search, browser} = setup();
  for (let i = 0; i < 3; i++) {
    search.append(new Int16Array(voiceFrameSamples).fill(900).buffer);
  }
  events.emit('conversation.item.input_audio_transcription.delta', {delta: 'show'});
  events.emit('conversation.item.input_audio_transcription.delta', {delta: ' cafes'});
  expect(browser).toHaveBeenLastCalledWith({type: 'transcript', text: 'show cafes'});
  search.submit({currentQuery: ''});
  expect(send).toHaveBeenLastCalledWith({type: 'input_audio_buffer.commit'});
  events.emit('conversation.item.input_audio_transcription.completed', {transcript: ''});
  await vi.waitFor(() =>
    expect(browser).toHaveBeenLastCalledWith({
      type: 'error',
      message: expect.stringContaining('No speech'),
    }),
  );
});

it('finishes the query independently once transcription completes', async () => {
  const {search, browser} = setup();
  for (let i = 0; i < 3; i++) {
    search.append(new Int16Array(voiceFrameSamples).fill(900).buffer);
  }
  search.submit({currentQuery: ''});
  events.emit('conversation.item.input_audio_transcription.completed', {
    transcript: 'cafes',
  });
  expect(close).toHaveBeenCalledOnce();
  events.emit('error', new Error('late socket error'));
  await vi.waitFor(() =>
    expect(browser).toHaveBeenLastCalledWith({type: 'result', query: 'tag[type.cafe]'}),
  );
});

it('keeps listening while speech continues ahead of the transcript', async () => {
  vi.useFakeTimers();
  const {search, browser} = setup();
  try {
    for (let i = 0; i < 3; i++) {
      search.append(new Int16Array(voiceFrameSamples).fill(900).buffer);
    }
    events.emit('conversation.item.input_audio_transcription.delta', {
      delta: 'Show me cafes. Okay, search.',
    });
    await vi.runAllTimersAsync();
    expect(browser).toHaveBeenLastCalledWith({
      type: 'draft',
      query: 'tag[type.cafe]',
      stale: false,
      immediateConfirmation: false,
    });
  } finally {
    search.close();
    vi.useRealTimers();
  }
});

it('sends ready and the final result once despite repeated session events', async () => {
  const {search, browser} = setup();

  for (let i = 0; i < 3; i++) {
    search.append(new Int16Array(voiceFrameSamples).fill(900).buffer);
  }

  search.submit({currentQuery: ''});
  events.emit('session.updated');
  events.emit('conversation.item.input_audio_transcription.completed', {
    transcript: 'cafes',
  });
  events.emit('conversation.item.input_audio_transcription.completed', {transcript: ''});

  await vi.waitFor(() =>
    expect(browser.mock.calls).toEqual([
      [{type: 'ready'}],
      [{type: 'transcript', text: 'cafes'}],
      [{type: 'result', query: 'tag[type.cafe]'}],
    ]),
  );
  expect(close).toHaveBeenCalledOnce();
});
