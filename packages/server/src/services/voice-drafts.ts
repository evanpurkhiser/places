import type {
  VoiceContext,
  VoiceProgress,
  VoiceResult,
} from '@places/common/contract/voice';

import type {createQueryGenerator} from './voice-query.ts';

type Generate = ReturnType<typeof createQueryGenerator>;

// After the first previews, wait for a longer pause so late confirmations
// still reach the model without generating on every partial phrase.
const fastDrafts = 3;

function sameContext(a: VoiceContext, b: VoiceContext) {
  return (
    a.currentQuery === b.currentQuery &&
    a.referencePoint?.longitude === b.referencePoint?.longitude &&
    a.referencePoint?.latitude === b.referencePoint?.latitude
  );
}

export function createVoiceDrafts(
  generate: Generate,
  initial: VoiceContext,
  send: (message: VoiceProgress) => void,
) {
  const session = new AbortController();
  let text = '';
  let previousDraft: string | undefined;
  let started = 0;
  let submitted = false;
  let timer: NodeJS.Timeout | undefined;
  let draft:
    | {source: string; controller: AbortController; query: Promise<string | null>}
    | undefined;

  function clearDraft() {
    clearTimeout(timer);
    draft?.controller.abort();
    draft = undefined;
  }

  function startDraft() {
    const source = text;
    const controller = new AbortController();
    started++;
    const query = generate(
      source,
      {...initial, previousDraft},
      controller.signal,
      'draft',
    )
      .then(result => {
        if (controller.signal.aborted || result.type !== 'result') {
          return null;
        }

        const stale = source !== text;
        send({
          type: 'draft',
          stale,
          query: result.query,
          immediateConfirmation: !stale && !submitted && result.immediateConfirmation,
        });
        previousDraft = result.query;
        return result.query;
      })
      // A failed prediction must leave the final request available.
      .catch(() => null);
    draft = {source, controller, query};
  }

  function revise(transcript: string) {
    const next = transcript.trim().replaceAll(/\s+/g, ' ');

    if (text === next) {
      return false;
    }

    clearTimeout(timer);
    text = next;
    send({type: 'transcript', text});
    return true;
  }

  return {
    partial(transcript: string) {
      if (!revise(transcript)) {
        return;
      }

      const source = text;
      const pauseMs = started < fastDrafts && source.length >= 12 ? 180 : 650;

      timer = setTimeout(async () => {
        await draft?.query;

        if (
          !session.signal.aborted &&
          !submitted &&
          text === source &&
          draft?.source !== text
        ) {
          startDraft();
        }
      }, pauseMs);
    },
    async final(transcript: string, context: VoiceContext): Promise<VoiceResult> {
      submitted = true;
      clearTimeout(timer);
      revise(transcript);

      if (!text) {
        return {type: 'error', message: 'No speech detected. Try again.'};
      }

      if (draft?.source !== text || !sameContext(initial, context)) {
        clearDraft();
      }

      const query = await draft?.query;
      session.signal.throwIfAborted();

      if (query) {
        return {type: 'result', query};
      }

      const result = await generate(
        text,
        {...context, previousDraft},
        session.signal,
        'final',
      );
      return result.type === 'result' ? {type: 'result', query: result.query} : result;
    },
    close() {
      clearDraft();
      session.abort();
    },
  };
}
