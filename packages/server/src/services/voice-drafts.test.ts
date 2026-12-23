import {afterEach, expect, it, vi} from 'vitest';

import {createVoiceDrafts} from './voice-drafts.ts';

const initial = {currentQuery: ''};
const result = {type: 'result', query: 'tag[type.cafe]'} as const;
const text = 'show me cafes';

function setup() {
  vi.useFakeTimers();
  const generate = vi
    .fn<Parameters<typeof createVoiceDrafts>[0]>()
    .mockResolvedValue(result);
  const send = vi.fn();
  const drafts = createVoiceDrafts(generate, initial, send);
  drafts.partial(text);
  return {drafts, generate, send};
}

afterEach(() => {
  vi.useRealTimers();
});

it('reuses an in-flight prediction for the same final text', async () => {
  const {drafts, generate} = setup();
  const pending = Promise.withResolvers<typeof result>();
  generate.mockReturnValueOnce(pending.promise);
  await vi.runAllTimersAsync();
  const final = drafts.final(text, initial);
  pending.resolve(result);
  expect(await final).toEqual(result);
  expect(generate).toHaveBeenCalledOnce();
});

it('keeps one prediction in flight and marks an outdated result stale', async () => {
  const {drafts, generate, send} = setup();
  const pending = Promise.withResolvers<typeof result>();
  generate.mockReturnValueOnce(pending.promise);
  await vi.runAllTimersAsync();
  drafts.partial(`${text} open`);
  await vi.runAllTimersAsync();
  expect(generate).toHaveBeenCalledOnce();
  pending.resolve(result);
  await vi.runAllTimersAsync();
  expect(send).toHaveBeenCalledWith({type: 'draft', query: result.query, stale: true});
  expect(send).toHaveBeenLastCalledWith({
    type: 'draft',
    query: result.query,
    stale: false,
  });
});

it.each([
  [`${text} now`, initial],
  [text, {currentQuery: 'open[@now]'}],
  [text, {...initial, referencePoint: {latitude: 1, longitude: 2}}],
] as const)('regenerates on a change to %s or %o', async (final, context) => {
  const {drafts, generate} = setup();
  await vi.runAllTimersAsync();
  await drafts.final(final, context);
  expect(generate).toHaveBeenLastCalledWith(
    final,
    {...context, previousDraft: result.query},
    expect.any(AbortSignal),
    'final',
  );
});

it('limits predictions and reserves a final attempt', async () => {
  const {drafts, generate} = setup();
  for (let i = 0; i < 6; i++) {
    drafts.partial(text + i);
    await vi.runAllTimersAsync();
  }
  expect(generate).toHaveBeenCalledTimes(3);
  await drafts.final(text, initial);
  expect(generate).toHaveBeenCalledTimes(4);
});

it('aborts the active request on disconnect', async () => {
  const {drafts, generate} = setup();
  await vi.runAllTimersAsync();
  drafts.close();
  expect(generate.mock.calls[0]?.[2].aborted).toBe(true);
});

it('references only the latest preview sent during this recording', async () => {
  const {drafts, generate} = setup();
  await vi.runAllTimersAsync();
  expect(generate.mock.calls[0]?.[1].previousDraft).toBeUndefined();

  const revised = 'tag[type.cafe] open[@now]';
  generate.mockResolvedValueOnce({type: 'result', query: revised});
  drafts.partial(`${text} open`);
  await vi.runAllTimersAsync();
  expect(generate.mock.calls[1]?.[1].previousDraft).toBe(result.query);

  generate.mockResolvedValueOnce({type: 'error', message: 'Unsupported'});
  drafts.partial(`${text} open um`);
  await vi.runAllTimersAsync();
  await drafts.final(`${text} open um make those red`, initial);
  expect(generate.mock.calls[3]?.[1].previousDraft).toBe(revised);
});

it('excludes an unfinished prediction when the final transcript changes', async () => {
  const {drafts, generate, send} = setup();
  const pending = Promise.withResolvers<typeof result>();
  generate.mockReturnValueOnce(pending.promise);
  await vi.runAllTimersAsync();
  await drafts.final(`${text} actually restaurants`, initial);
  pending.resolve(result);
  await vi.runAllTimersAsync();
  expect(generate.mock.calls[1]?.[1].previousDraft).toBeUndefined();
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({type: 'draft'}));
});
