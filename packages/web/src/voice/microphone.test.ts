import {afterEach, expect, it, vi} from 'vitest';

import {requestMicrophone} from './microphone.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

function delayedPermission() {
  const stop = vi.fn();
  const track = Object.assign(new EventTarget(), {stop});
  const stream = {getAudioTracks: () => [track]};
  const permission = Promise.withResolvers<typeof stream>();
  const getUserMedia = vi.fn(() => permission.promise);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  return {permission, getUserMedia, stop, stream};
}

it('requests permission and starts audio in the same gesture', async () => {
  const {permission, getUserMedia, stream} = delayedPermission();
  const resume = vi.fn();
  const input = requestMicrophone(new AbortController().signal, resume, vi.fn());

  expect(getUserMedia).toHaveBeenCalledWith({audio: true});
  expect(resume).toHaveBeenCalledOnce();

  permission.resolve(stream);
  expect(await input).toMatchObject({stream});
});

it('stops a microphone granted after cancellation', async () => {
  const {permission, stream, stop} = delayedPermission();
  const controller = new AbortController();
  const input = requestMicrophone(controller.signal, vi.fn(), vi.fn());

  controller.abort();
  permission.resolve(stream);

  await expect(input).rejects.toMatchObject({name: 'AbortError'});
  expect(stop).toHaveBeenCalledOnce();
});
