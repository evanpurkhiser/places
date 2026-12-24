import {assert, expect, it} from 'vitest';

import {voiceFrameBytes} from '../voice-audio.ts';

import {voiceClientMessage} from './voice.ts';

it.each(['start', 'submit'])('decodes a %s control message', type => {
  const message = {type, context: {currentQuery: 'open[@now]'}};
  expect(voiceClientMessage.parse(JSON.stringify(message))).toEqual(message);
});

it('accepts an Opus packet without copying its bytes', () => {
  const data = new ArrayBuffer(60);
  const message = voiceClientMessage.parse(data);
  assert(message.type === 'audio');
  expect(message.data).toBe(data);
});

it.each([
  'bad json',
  '{"type":"audio","data":[]}',
  '{"type":"submit"}',
  new ArrayBuffer(0),
  new ArrayBuffer(1276),
  new ArrayBuffer(voiceFrameBytes),
  new Blob(),
])('rejects invalid client input %#', data => {
  expect(voiceClientMessage.safeParse(data).success).toBe(false);
});
