// @vitest-environment happy-dom
import {act, createElement, useLayoutEffect} from 'react';

import {MotionGlobalConfig} from 'motion/react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';

import {createRecording} from './recording.ts';
import {useVoiceSearch, type VoiceSearch} from './use-voice-search.ts';
import {VoiceControls} from './VoiceSearch.tsx';

vi.mock('./recording.ts', () => ({createRecording: vi.fn()}));

afterEach(() => {
  MotionGlobalConfig.skipAnimations = false;
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function mockRecording() {
  const result = Promise.withResolvers<string>();
  const session = {
    start: vi.fn(() => result.promise),
    stop: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
  };
  vi.mocked(createRecording).mockReturnValueOnce(session);
  return {result, session};
}

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  MotionGlobalConfig.skipAnimations = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  const onQuery = vi.fn();
  let voice: VoiceSearch;

  function Harness({query}: {query: string}) {
    const value = useVoiceSearch({currentQuery: query, onQuery});
    useLayoutEffect(() => {
      voice = value;
    });
    return createElement(VoiceControls, {voice: value, idleAction: 'Filters'});
  }

  async function render(query: string) {
    await act(() => root.render(createElement(Harness, {query})));
  }

  function getVoice() {
    return voice;
  }

  async function unmount() {
    await act(() => root.unmount());
  }

  await render('');
  return {container, getVoice, onQuery, render, unmount};
}

it('disables the trigger while busy and keeps cancellation available', async () => {
  mockRecording();
  const {container, getVoice, unmount} = await setup();
  await act(() => {
    void getVoice().start();
  });

  const [options] = vi.mocked(createRecording).mock.calls[0];
  for (const state of [
    'starting',
    'loading',
    'activating',
    'recording',
    'processing',
  ] as const) {
    await act(() => options.onState(state));
    const [trigger, cancel] = container.querySelectorAll('button');
    expect(trigger.disabled).toBe(['starting', 'loading', 'processing'].includes(state));
    expect(cancel.disabled).toBe(false);
  }

  await unmount();
});

it('keeps a replacement session active when an earlier cancellation settles', async () => {
  const first = mockRecording();
  const next = mockRecording();
  const {getVoice, onQuery, unmount} = await setup();

  await act(() => {
    void getVoice().start();
    void getVoice().start();
    expect(createRecording).toHaveBeenCalledOnce();
    getVoice().cancel();
    void getVoice().start();
    vi.mocked(createRecording).mock.calls[1]?.[0].onState('recording');
  });
  await act(() => first.result.reject(new Error('Cancelled')));
  expect(getVoice().state).toBe('recording');
  expect(getVoice().error).toBe('');

  await act(() => next.result.resolve('open[@now]'));
  expect(onQuery).toHaveBeenCalledExactlyOnceWith('open[@now]');
  expect(getVoice().state).toBe('idle');
  await unmount();
});

it('cancels on external edits and ignores the late query', async () => {
  const {session, result} = mockRecording();
  const {getVoice, onQuery, render, unmount} = await setup();
  await act(() => {
    void getVoice().start();
  });
  await render('name[coffee]');
  expect(session.cancel).toHaveBeenCalledOnce();
  await act(() => result.resolve('open[@now]'));
  expect(onQuery).not.toHaveBeenCalled();
  await unmount();
});

it('clears microphone errors when the query changes and cancels on unmount', async () => {
  const first = mockRecording();
  const next = mockRecording();
  const {getVoice, render, unmount} = await setup();
  await act(() => {
    void getVoice().start();
    first.result.reject(new DOMException('Denied', 'NotAllowedError'));
  });
  expect(getVoice().error).toContain('Microphone blocked');
  await render('name[coffee]');
  expect(getVoice().error).toBe('');
  await act(() => {
    void getVoice().start();
  });
  await unmount();
  expect(next.session.cancel).toHaveBeenCalledOnce();
});

it('keeps revisions out of live announcements and discards the draft on cancel', async () => {
  const {session, result} = mockRecording();
  const {container, onQuery, unmount} = await setup();

  await act(() => container.querySelector('button')?.click());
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

  expect(container.querySelector('[role="status"]')?.textContent).toBe('Listening');
  expect(container.querySelector('code[data-stale="true"]')?.textContent).toBe(
    'tag[type.cafe]',
  );
  await act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Cancel voice search"]')
      ?.click(),
  );
  expect(session.cancel).toHaveBeenCalledOnce();
  await act(() => result.resolve('tag[type.cafe]'));
  expect(onQuery).not.toHaveBeenCalled();
  expect(container.textContent).toBe('Filters');
  await unmount();
});
