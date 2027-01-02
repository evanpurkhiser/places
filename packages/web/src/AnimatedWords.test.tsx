// @vitest-environment happy-dom
import './test-setup.ts';

import {render} from '@testing-library/react';
import {expect, it} from 'vitest';

import {AnimatedWords} from './AnimatedWords.tsx';

function setup() {
  const {container, rerender} = render(<AnimatedWords>{''}</AnimatedWords>);

  return (text: string) => {
    rerender(<AnimatedWords>{text}</AnimatedWords>);
    expect(container.textContent).toBe(text);
    return container.querySelectorAll('span');
  };
}

it('preserves the same word nodes around multiple corrections and insertions', () => {
  const revise = setup();
  const before = revise('Find coffee near the park');
  const after = revise('Find good tea near the lake now.');
  expect(after[0]).toBe(before[0]);
  expect(after[3]).toBe(before[2]);
  expect(after[4]).toBe(before[3]);
  expect(after[2]).not.toBe(before[1]);
  expect(after[5]).not.toBe(before[4]);
});

it('keeps repeated words distinct across punctuation edits and deletions', () => {
  const revise = setup();
  const before = revise('Coffee or tea or cake');
  const after = revise('“Coffee”  or or cake!');
  expect(after[1]).toBe(before[1]);
  expect(after[2]).toBe(before[3]);
  expect(after[3]).toBe(before[4]);
  revise('');
  revise('附近的咖啡店 ☕');
});
