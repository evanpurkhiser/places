// @vitest-environment happy-dom
import '../test-setup.ts';

import {act, render, renderHook, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, expect, it, vi} from 'vitest';

import {createRecording} from './recording.ts';
import {mockRecording} from './test-recording.ts';
import {useVoiceSearch} from './use-voice-search.ts';
import {VoiceControls} from './VoiceSearch.tsx';

vi.mock('./recording.ts', () => ({createRecording: vi.fn()}));

afterEach(() => {
  vi.resetAllMocks();
});

function setupHook() {
  const onQuery = vi.fn();
  const {result, rerender, unmount} = renderHook(
    (currentQuery: string) => useVoiceSearch({currentQuery, onQuery}),
    {initialProps: ''},
  );

  return {voice: result, rerender, unmount, onQuery};
}

async function startRecording() {
  const user = userEvent.setup();
  const onQuery = vi.fn();

  function Controls() {
    const voice = useVoiceSearch({currentQuery: '', onQuery});
    return <VoiceControls voice={voice} idleAction="Filters" />;
  }

  render(<Controls />);
  await user.click(screen.getByRole('button', {name: 'Search by voice'}));

  return {user, onQuery};
}

it('disables the trigger while busy and keeps cancellation available', async () => {
  mockRecording();
  await startRecording();

  const [options] = vi.mocked(createRecording).mock.calls[0];

  for (const [state, name, busy] of [
    ['starting', 'Waiting for microphone', true],
    ['loading', 'Starting audio', true],
    ['activating', 'Tap to enable audio', false],
    ['recording', 'Stop recording and search', false],
    ['processing', 'Building search', true],
  ] as const) {
    await act(() => options.onState(state));
    const trigger = screen.getByRole('button', {name});

    if (busy) {
      expect(trigger).toBeDisabled();
    } else {
      expect(trigger).toBeEnabled();
    }

    expect(screen.getByRole('button', {name: 'Cancel voice search'})).toBeEnabled();
  }
});

it('keeps a replacement session active when an earlier cancellation settles', async () => {
  const first = mockRecording();
  const next = mockRecording();
  const {voice, onQuery} = setupHook();

  await act(() => {
    void voice.current.start();
    void voice.current.start();
    expect(createRecording).toHaveBeenCalledOnce();
    voice.current.cancel();
    void voice.current.start();
    vi.mocked(createRecording).mock.calls[1]?.[0].onState('recording');
  });
  await act(() => first.result.reject(new Error('Cancelled')));
  expect(voice.current.state).toBe('recording');
  expect(voice.current.error).toBe('');

  await act(() => next.result.resolve('open[@now]'));
  expect(onQuery).toHaveBeenCalledExactlyOnceWith('open[@now]');
  expect(voice.current.state).toBe('idle');
});

it('cancels on external edits and ignores the late query', async () => {
  const {session, result} = mockRecording();
  const {voice, onQuery, rerender} = setupHook();
  await act(() => {
    void voice.current.start();
  });
  rerender('name[coffee]');
  expect(session.cancel).toHaveBeenCalledOnce();
  await act(() => result.resolve('open[@now]'));
  expect(onQuery).not.toHaveBeenCalled();
});

it('clears microphone errors when the query changes and cancels on unmount', async () => {
  const first = mockRecording();
  const next = mockRecording();
  const {voice, rerender, unmount} = setupHook();
  await act(() => {
    void voice.current.start();
    first.result.reject(new DOMException('Denied', 'NotAllowedError'));
  });
  expect(voice.current.error).toContain('Microphone blocked');
  rerender('name[coffee]');
  expect(voice.current.error).toBe('');
  await act(() => {
    void voice.current.start();
  });
  unmount();
  expect(next.session.cancel).toHaveBeenCalledOnce();
});

it('keeps revisions out of live announcements and discards the draft on cancel', async () => {
  const {session, result} = mockRecording();
  const {user, onQuery} = await startRecording();
  const [[options]] = vi.mocked(createRecording).mock.calls;
  await act(() => {
    options.onState('recording');
    options.onProgress({type: 'transcript', text: 'cafes'});
    options.onProgress({
      type: 'draft',
      query: 'tag[type.cafe]',
      stale: false,
      immediateConfirmation: false,
    });
    options.onProgress({type: 'transcript', text: 'cafes open now'});
  });

  expect(screen.getByRole('status')).toHaveTextContent(/^Listening$/);
  const draft = screen.getByRole('code');
  expect(draft).toHaveTextContent('tag[type.cafe]');
  expect(draft).toHaveAttribute('data-stale', 'true');

  await user.click(screen.getByRole('button', {name: 'Cancel voice search'}));
  expect(session.cancel).toHaveBeenCalledOnce();
  await act(() => result.resolve('tag[type.cafe]'));
  expect(onQuery).not.toHaveBeenCalled();
  expect(screen.getByText('Filters')).toBeInTheDocument();
});
