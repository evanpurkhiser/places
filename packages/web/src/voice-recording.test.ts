import {afterEach, expect, it, vi} from 'vitest';

import {createRecording} from './voice-recording.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(state: AudioContextState = 'running') {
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
      state = state;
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
  const onState = vi.fn();
  const session = createRecording({
    onState,
    submission: () => ({currentQuery: ''}),
  });
  return {
    session,
    onState,
    connect,
    close,
    stop,
    socket,
    stream,
    getUserMedia,
    port,
    connection,
  };
}

it('allows cancellation before the microphone is ready', async () => {
  const {session, stop, socket, stream, getUserMedia} = setup();
  const permission = Promise.withResolvers<typeof stream>();
  getUserMedia.mockReturnValue(permission.promise);
  const result = session.start();

  session.cancel();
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

it('waits for an explicit stop even at the frame limit', async () => {
  const {session, port, connection} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"ready":true}'});

  const frame = new Int16Array(960).fill(1000);

  for (let i = 0; i < 751; i++) {
    port.onmessage?.({data: frame});
  }

  expect(connection.send).toHaveBeenCalledTimes(750);
  session.stop();
  expect(connection.send).toHaveBeenCalledTimes(751);
  expect(connection.send).toHaveBeenLastCalledWith('{"currentQuery":""}');

  session.stop();
  connection.onmessage({data: '{"query":"tag[type.cafe]"}'});
  await expect(result).resolves.toBe('tag[type.cafe]');
});

it('keeps recording through initial silence and long pauses until stop', async () => {
  const {session, port, connection, stop} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"ready":true}'});

  for (const volume of [0, 1000, 0, 1000]) {
    const data = new Int16Array(960).fill(volume);

    for (let i = 0; i < 100; i++) {
      port.onmessage?.({data});
    }

    await vi.advanceTimersByTimeAsync(4000);
  }

  expect(stop).not.toHaveBeenCalled();
  expect(connection.send).toHaveBeenCalledTimes(400);
  session.stop();
  expect(connection.send).toHaveBeenLastCalledWith('{"currentQuery":""}');
  connection.onmessage({data: '{"query":"tag[type.cafe]"}'});
  await expect(result).resolves.toBe('tag[type.cafe]');
});

it.each([
  ['running', 'loading'],
  ['suspended', 'activating'],
] as const)(
  'reports the startup step for a %s audio context',
  async (state, expected) => {
    const {session, onState} = setup(state);
    const result = session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onState).toHaveBeenLastCalledWith(expected);
    session.cancel();
    await expect(result).rejects.toMatchObject({name: 'AbortError'});
  },
);

it('flushes buffered audio before a stop requested during connection setup', async () => {
  const {session, port, connection, stop} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  const data = new Int16Array(960).fill(1000);
  port.onmessage?.({data});
  session.stop();
  expect(stop).toHaveBeenCalledOnce();

  connection.onmessage({data: '{"ready":true}'});
  expect(connection.send.mock.calls).toEqual([[data], ['{"currentQuery":""}']]);
  session.cancel();

  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  expect(stop).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('releases capture on cancellation without submitting the recording', async () => {
  const {session, port, connection, stop} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"ready":true}'});
  const data = new Int16Array(960);
  port.onmessage?.({data});
  session.cancel();

  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  expect(connection.send.mock.calls).toEqual([[data]]);
  expect(stop).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
});
