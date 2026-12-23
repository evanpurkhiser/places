import {afterEach, expect, it, vi} from 'vitest';

import {createDraftScheduler} from './scheduler.ts';

function setup() {
  vi.useFakeTimers();
  const first = Promise.withResolvers<string>();
  const predict = vi
    .fn<Parameters<typeof createDraftScheduler>[0]>()
    .mockResolvedValue('second')
    .mockReturnValueOnce(first.promise);
  const scheduler = createDraftScheduler(predict);
  scheduler.schedule('cafes');
  return {scheduler, predict, first};
}

afterEach(() => {
  vi.useRealTimers();
});

it('keeps only the latest queued transcript while a prediction runs', async () => {
  const {scheduler, predict, first} = setup();
  await vi.runAllTimersAsync();
  scheduler.schedule('cafes open');
  await vi.runAllTimersAsync();
  scheduler.schedule('cafes open now');
  await vi.runAllTimersAsync();
  expect(predict).toHaveBeenCalledOnce();

  first.resolve('first');
  await vi.advanceTimersByTimeAsync(0);
  expect(predict.mock.calls.map(([text]) => text)).toEqual(['cafes', 'cafes open now']);
  expect(await scheduler.finish('cafes open now')).toBe('second');
});

it('respects the latest debounce when a correction restores earlier wording', async () => {
  const {scheduler, predict, first} = setup();
  await vi.runAllTimersAsync();
  scheduler.schedule('cafes open now');
  await vi.runAllTimersAsync();
  scheduler.schedule('cafes open tomorrow');
  scheduler.schedule('cafes open now');
  first.resolve('first');

  await vi.advanceTimersByTimeAsync(179);
  expect(predict).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(predict).toHaveBeenLastCalledWith('cafes open now', expect.any(AbortSignal));
});

it('cancels the queue on submission and the matching prediction on close', async () => {
  const {scheduler, predict, first} = setup();
  await vi.runAllTimersAsync();
  scheduler.schedule('cafes open');
  const query = scheduler.finish('cafes');
  expect(predict.mock.calls[0]?.[1].aborted).toBe(false);
  scheduler.finish();
  expect(predict.mock.calls[0]?.[1].aborted).toBe(true);

  first.reject(new Error('cancelled'));
  expect(await query).toBeNull();
  await vi.runAllTimersAsync();
  expect(predict).toHaveBeenCalledOnce();
});
