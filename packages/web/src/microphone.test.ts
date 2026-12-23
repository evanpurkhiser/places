import {afterEach, expect, it, vi} from 'vitest';

import {requestMicrophone} from './microphone.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

function delayedPermission() {
  const permission = Promise.withResolvers<{
    getTracks: () => Array<{stop: () => void}>;
  }>();
  const getUserMedia = vi.fn(() => permission.promise);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  const stop = vi.fn();
  const stream = {getTracks: () => [{stop}]};
  return {permission, getUserMedia, stop, stream};
}

it('requests permission and starts audio in the same gesture', async () => {
  const {permission, getUserMedia, stream} = delayedPermission();
  const resume = vi.fn();
  const input = requestMicrophone(new AbortController().signal, resume);

  expect(getUserMedia).toHaveBeenCalledWith({audio: true});
  expect(resume).toHaveBeenCalledOnce();

  permission.resolve(stream);
  expect(await input).toMatchObject({stream});
});

it('stops a microphone granted after cancellation', async () => {
  const {permission, stream, stop} = delayedPermission();
  const controller = new AbortController();
  const input = requestMicrophone(controller.signal, vi.fn());

  controller.abort();
  permission.resolve(stream);

  expect(await input).toBeUndefined();
  expect(stop).toHaveBeenCalledOnce();
});
