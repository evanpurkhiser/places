import {voiceFrameSamples} from '@places/common/voice-audio';
import {afterEach, expect, it, vi} from 'vitest';

import {createRecording} from './recording.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(state: AudioContextState = 'running') {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const stop = vi.fn();
  const track = Object.assign(new EventTarget(), {stop});
  const stream = {getAudioTracks: () => [track]};
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}});
  const addModule = vi.fn(() => Promise.resolve());
  const connect = vi.fn();
  const close = vi.fn();
  vi.stubGlobal(
    'AudioContext',
    class {
      state = state;
      audioWorklet = {addModule};
      resume = vi.fn(() => Promise.resolve());
      close = close;
      createMediaStreamSource() {
        return {connect};
      }
    },
  );
  const port: {
    onmessage?: ((event: {data: Int16Array | 'drained'}) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  } = {
    postMessage: vi.fn(() => port.onmessage?.({data: 'drained'})),
    close: vi.fn(),
  };
  const node = {port, disconnect: vi.fn(), onprocessorerror: vi.fn()};
  vi.stubGlobal(
    'AudioWorkletNode',
    vi.fn(function () {
      return node;
    }),
  );
  const encoder = mockEncoder();
  const connection = {
    bufferedAmount: 0,
    send: vi.fn(),
    close: vi.fn(),
    onopen: vi.fn(),
    onmessage: vi.fn(),
  };
  const socket = vi.fn(function () {
    return connection;
  });
  vi.stubGlobal('WebSocket', socket);
  const onState = vi.fn();
  const onProgress = vi.fn();
  const session = createRecording({
    onState,
    onProgress,
    getContext: () => ({currentQuery: ''}),
  });
  return {
    session,
    track,
    node,
    addModule,
    onProgress,
    onState,
    connect,
    close,
    stop,
    socket,
    stream,
    getUserMedia,
    port,
    connection,
    ...encoder,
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

it('releases a late microphone grant if the worklet fails during permission', async () => {
  const {session, addModule, getUserMedia, stream, stop} = setup();
  const permission = Promise.withResolvers<typeof stream>();
  getUserMedia.mockReturnValue(permission.promise);
  addModule.mockRejectedValueOnce(new Error('Worklet unavailable'));

  await expect(session.start()).rejects.toThrow('Worklet unavailable');

  permission.resolve(stream);
  await vi.advanceTimersByTimeAsync(0);
  expect(stop).toHaveBeenCalledOnce();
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

it('streams every frame of a long recording until stopped', async () => {
  const {session, port, connection, stop} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});

  const frame = new Int16Array(voiceFrameSamples).fill(1000);

  for (let i = 0; i < 3000; i++) {
    port.onmessage?.({data: frame});
  }

  await vi.advanceTimersByTimeAsync(120000);
  port.onmessage?.({data: frame});
  expect(stop).not.toHaveBeenCalled();
  expect(connection.send).toHaveBeenCalledTimes(3001);
  session.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(connection.send).toHaveBeenCalledTimes(3002);
  expect(connection.send).toHaveBeenLastCalledWith(
    '{"type":"submit","context":{"currentQuery":""}}',
  );

  session.stop();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"result","query":"tag[type.cafe]"}'});
  await expect(result).resolves.toBe('tag[type.cafe]');
});

it('keeps recording through initial silence and long pauses until stop', async () => {
  const {session, port, connection, stop} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});

  for (const volume of [0, 1000, 0, 1000]) {
    const data = new Int16Array(voiceFrameSamples).fill(volume);

    for (let i = 0; i < 100; i++) {
      port.onmessage?.({data});
    }

    await vi.advanceTimersByTimeAsync(4000);
  }

  expect(stop).not.toHaveBeenCalled();
  expect(connection.send).toHaveBeenCalledTimes(400);
  session.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(connection.send).toHaveBeenLastCalledWith(
    '{"type":"submit","context":{"currentQuery":""}}',
  );
  connection.onmessage({data: '{"type":"result","query":"tag[type.cafe]"}'});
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
  const {session, port, connection, stop, packet} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  const data = new Int16Array(voiceFrameSamples).fill(1000);
  port.onmessage?.({data});
  session.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(stop).toHaveBeenCalledOnce();

  connection.onmessage({data: '{"type":"ready"}'});
  expect(connection.send.mock.calls).toEqual([
    [packet],
    ['{"type":"submit","context":{"currentQuery":""}}'],
  ]);
  session.cancel();

  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  expect(stop).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('releases capture on cancellation without submitting the recording', async () => {
  const {session, port, connection, stop, packet} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});
  const data = new Int16Array(voiceFrameSamples);
  port.onmessage?.({data});
  session.cancel();

  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  expect(connection.send.mock.calls).toEqual([[packet]]);
  expect(stop).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
});

it('keeps previews separate from submitted searches and ignores late updates', async () => {
  const {session, connection, onProgress} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onopen();
  expect(connection.send).toHaveBeenCalledWith(
    '{"type":"start","context":{"currentQuery":""}}',
  );
  connection.onmessage({data: '{"type":"ready"}'});
  const draft = {
    type: 'draft',
    query: 'tag[type.cafe]',
    stale: false,
    immediateConfirmation: false,
  };
  connection.onmessage({data: JSON.stringify(draft)});
  expect(onProgress).toHaveBeenCalledWith(draft);
  session.cancel();
  connection.onmessage({data: '{"type":"transcript","text":"late"}'});
  expect(onProgress).toHaveBeenCalledOnce();
  await expect(result).rejects.toMatchObject({name: 'AbortError'});
});

it('releases the microphone if the transcription handshake stalls during capture', async () => {
  const {session, port, stop, connection} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  port.onmessage?.({data: new Int16Array(voiceFrameSamples)});
  const rejected = expect(result).rejects.toThrow('Voice connection timed out');
  await vi.advanceTimersByTimeAsync(12000);
  await rejected;
  expect(stop).toHaveBeenCalledOnce();
  expect(connection.close).toHaveBeenCalledOnce();
});

it('submits once on explicit confirmation and waits for the validated result', async () => {
  const {session, port, connection, stop, onState} = setup();
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});
  port.onmessage?.({data: new Int16Array(voiceFrameSamples)});
  const data = JSON.stringify({
    type: 'draft',
    query: 'tag[type.cafe]',
    stale: false,
    immediateConfirmation: true,
  });
  connection.onmessage({data});
  expect(stop).toHaveBeenCalledOnce();
  expect(onState).toHaveBeenLastCalledWith('processing');
  session.stop();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data});
  expect(connection.send).toHaveBeenCalledTimes(2);
  expect(connection.send).toHaveBeenLastCalledWith(
    '{"type":"submit","context":{"currentQuery":""}}',
  );
  connection.onmessage({data: '{"type":"result","query":"tag[type.cafe] open[@now]"}'});
  await expect(result).resolves.toBe('tag[type.cafe] open[@now]');
});

it('reports unsupported Opus encoding and releases capture', async () => {
  const {session, stop, socket} = setup();
  vi.stubGlobal('AudioEncoder', {
    isConfigSupported: () => Promise.resolve({supported: false}),
  });
  await expect(session.start()).rejects.toThrow('Opus encoding');
  expect(stop).toHaveBeenCalledOnce();
  expect(socket).not.toHaveBeenCalled();
});

it('cancels pending submission while the encoder drains', async () => {
  const {session, flush, closeEncoder, connection} = setup();
  const pending = Promise.withResolvers<void>();
  flush.mockReturnValue(pending.promise);
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});
  session.stop();
  expect(flush).toHaveBeenCalledOnce();

  session.cancel();
  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(connection.send).not.toHaveBeenCalled();
  expect(closeEncoder).toHaveBeenCalledOnce();
});

it('drains queued frames and a partial worklet batch before flushing Opus', async () => {
  const {session, port, stop, connection, flush, packet} = setup();
  port.postMessage.mockImplementation(() => {});
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  connection.onmessage({data: '{"type":"ready"}'});
  port.onmessage?.({data: new Int16Array(voiceFrameSamples)});
  session.stop();
  expect(stop).toHaveBeenCalledOnce();
  expect(port.postMessage).toHaveBeenCalledWith('drain');
  port.onmessage?.({data: new Int16Array(voiceFrameSamples)});
  port.onmessage?.({data: new Int16Array(128)});
  expect(flush).not.toHaveBeenCalled();

  port.onmessage?.({data: 'drained'});
  await vi.advanceTimersByTimeAsync(0);
  expect(flush).toHaveBeenCalledOnce();
  expect(connection.send.mock.calls).toEqual([
    [packet],
    [packet],
    [packet],
    ['{"type":"submit","context":{"currentQuery":""}}'],
  ]);

  connection.onmessage({data: '{"type":"result","query":"open[@now]"}'});
  await expect(result).resolves.toBe('open[@now]');
  expect(port.close).toHaveBeenCalledOnce();
});

it('cancels before the worklet drains without submitting audio', async () => {
  const {session, port, stop, flush, closeEncoder} = setup();
  port.postMessage.mockImplementation(() => {});
  const result = session.start();
  await vi.advanceTimersByTimeAsync(0);
  session.stop();
  session.cancel();

  await expect(result).rejects.toMatchObject({name: 'AbortError'});
  expect(flush).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  expect(closeEncoder).toHaveBeenCalledOnce();
  expect(port.close).toHaveBeenCalledOnce();
});

it.each(['microphone', 'processor', 'backlog'] as const)(
  'releases capture when the %s fails during recording',
  async failure => {
    const {session, track, node, connection, port, closeEncoder, stop} = setup();
    const result = session.start();
    await vi.advanceTimersByTimeAsync(0);
    connection.onmessage({data: '{"type":"ready"}'});
    const data = new Int16Array(voiceFrameSamples);
    port.onmessage?.({data});

    if (failure === 'microphone') {
      track.dispatchEvent(new Event('ended'));
    } else if (failure === 'processor') {
      node.onprocessorerror();
    } else {
      connection.bufferedAmount = 1_000_000;
      port.onmessage?.({data});
    }

    await expect(result).rejects.toThrow(/disconnected|processing failed|too slow/);
    expect(connection.send).toHaveBeenCalledOnce();
    expect(connection.close).toHaveBeenCalledOnce();
    expect(closeEncoder).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

function mockEncoder() {
  const packet = new Uint8Array([1, 2, 3]);
  const flush = vi.fn(() => Promise.resolve());
  const closeEncoder = vi.fn();
  vi.stubGlobal(
    'AudioData',
    class {
      close = vi.fn();
    },
  );
  vi.stubGlobal(
    'AudioEncoder',
    class {
      static isConfigSupported = () => Promise.resolve({supported: true});
      configure = vi.fn();
      close = closeEncoder;
      flush = flush;
      output: EncodedAudioChunkOutputCallback;

      constructor(options: AudioEncoderInit) {
        this.output = options.output;
      }

      encode() {
        this.output({
          type: 'key',
          byteLength: packet.byteLength,
          timestamp: 0,
          duration: 20000,
          copyTo: target => {
            if (target instanceof Uint8Array) {
              target.set(packet);
            }
          },
        });
      }
    },
  );
  return {packet, flush, closeEncoder};
}
