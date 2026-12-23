import type {
  VoiceContext,
  VoiceProgress,
  VoiceResult,
} from '@places/common/contract/voice';

import type {createQueryGenerator} from './voice-query.ts';

type Generate = ReturnType<typeof createQueryGenerator>;

// Limit work on partial speech. Final validation has its own repair budget.
const maxDrafts = 3;
const pauseMs = 180;

// Only a closing phrase after a request can corroborate the model's decision.
const confirmations = [
  "okay that's good",
  'okay search',
  'okay submit',
  'okay go ahead',
  "that's all",
  "that's it",
  "i'm done",
  'run the search',
  'submit the search',
];

function endsWithConfirmation(text: string) {
  const words = text
    .toLowerCase()
    .replaceAll('’', "'")
    .replaceAll(/[,.!]+/g, ' ')
    .trim()
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/\bok\b/g, 'okay');

  return confirmations.some(phrase => words.endsWith(` ${phrase}`));
}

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

  function startDraft(confirmation: boolean) {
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
          immediateConfirmation:
            !stale && !submitted && confirmation && result.immediateConfirmation,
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

      // Reserve one request for a spoken confirmation after the preview budget.
      const confirmation = endsWithConfirmation(text);
      if (
        confirmation ? started <= maxDrafts : text.length >= 12 && started < maxDrafts
      ) {
        const source = text;
        timer = setTimeout(async () => {
          await draft?.query;

          if (
            !session.signal.aborted &&
            !submitted &&
            text === source &&
            draft?.source !== text
          ) {
            startDraft(confirmation);
          }
        }, pauseMs);
      }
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
