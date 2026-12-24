// @vitest-environment happy-dom
import {act, createElement} from 'react';

import {MotionGlobalConfig} from 'motion/react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';

import {AnimatedWords} from './AnimatedWords.tsx';

afterEach(() => {
  MotionGlobalConfig.skipAnimations = false;
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  MotionGlobalConfig.skipAnimations = true;
  const element = document.createElement('div');
  const root = createRoot(element);

  async function render(text: string) {
    await act(() => root.render(createElement(AnimatedWords, null, text)));
    expect(element.textContent).toBe(text);
    return Array.from(element.querySelectorAll('span'));
  }

  async function unmount() {
    await act(() => root.unmount());
  }

  return {render, unmount};
}

it('preserves the same word nodes around multiple corrections and insertions', async () => {
  const {render, unmount} = setup();
  const before = await render('Find coffee near the park');
  const after = await render('Find good tea near the lake now.');
  expect(after[0]).toBe(before[0]);
  expect(after[3]).toBe(before[2]);
  expect(after[4]).toBe(before[3]);
  expect(after[2]).not.toBe(before[1]);
  expect(after[5]).not.toBe(before[4]);
  await unmount();
});

it('keeps repeated words distinct across punctuation edits and deletions', async () => {
  const {render, unmount} = setup();
  const before = await render('Coffee or tea or cake');
  const after = await render('“Coffee”  or or cake!');
  expect(after[1]).toBe(before[1]);
  expect(after[2]).toBe(before[3]);
  expect(after[3]).toBe(before[4]);
  await render('');
  await render('附近的咖啡店 ☕');
  await unmount();
});
