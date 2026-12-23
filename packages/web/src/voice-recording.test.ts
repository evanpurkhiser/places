import {afterEach, expect, it, vi} from 'vitest';

import {createRecording} from './voice-recording.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const stop = vi.fn();
  const stream = {getTracks: () => [{stop}]};
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  const connect = vi.fn();
  const close = vi.fn();
  vi.stubGlobal(
    'AudioContext',
    class {
      audioWorklet = {addModule: vi.fn(() => Promise.resolve())};
      resume = vi.fn(() => Promise.resolve());
      close = close;
      createMediaStreamSource() {
        return {connect};
      }
    },
  );
  const port: {onmessage?: ((event: {data: Int16Array}) => void) | null} = {};
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = port;
      disconnect = vi.fn();
    },
  );
  const connection = {
    send: vi.fn(),
    close: vi.fn(),
    onmessage: vi.fn(),
  };
  const socket = vi.fn(function () {
    return connection;
  });
  vi.stubGlobal('WebSocket', socket);
  const session = createRecording({
    isHolding: () => true,
    onState: vi.fn(),
    submission: () => ({currentQuery: ''}),
  });
  return {session, connect, close, stop, socket, stream, getUserMedia, port, connection};
}

it('cancels a hold released before the microphone is ready', async () => {
  const {session, stop, socket, stream, getUserMedia} = setup();
  const permission = Promise.withResolvers<typeof stream>();
  getUserMedia.mockReturnValue(permission.promise);
  const result = session.start();

  session.stop();
  await expect(result).rejects.toMatchObject({name: 'AbortError'});

  permission.resolve(stream);
  await vi.advanceTimersByTimeAsync(0);
  expect(stop).toHaveBeenCalledOnce();
  expect(socket).not.toHaveBeenCalled();
});

it('releases the microphone and clears timers if connecting the source fails', async () => {
  const {session, connect, close, stop, socket} = setup();
  connect.mockImplementation(() => {
    throw new Error('Source unavailable');
  });

  await expect(session.start()).rejects.toThrow('Source unavailable');

  expect(close).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
  expect(socket).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('submits at the frame limit and keeps processing after release', async () => {
  const {session, port, connection} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"ready":true}'});

  const frame = new Int16Array(960).fill(1000);

  for (let i = 0; i < 751; i++) {
    port.onmessage?.({data: frame});
  }

  expect(connection.send).toHaveBeenCalledTimes(751);
  expect(connection.send).toHaveBeenLastCalledWith('{"currentQuery":""}');

  session.stop();
  connection.onmessage({data: '{"query":"tag[type.cafe]"}'});
  await expect(result).resolves.toBe('tag[type.cafe]');
});
