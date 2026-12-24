import type {
  VoiceContext,
  VoiceProgress,
  VoiceResult,
} from '@places/common/contract/voice';

import type {createQueryGenerator} from './query.ts';
import {createDraftScheduler} from './scheduler.ts';

type Generate = ReturnType<typeof createQueryGenerator>;

interface Recording {
  transcript: string;
  previousDraft?: string;
}

function sameContext(a: VoiceContext, b: VoiceContext) {
  return (
    a.currentQuery === b.currentQuery &&
    a.referencePoint?.longitude === b.referencePoint?.longitude &&
    a.referencePoint?.latitude === b.referencePoint?.latitude
  );
}

/**
 * Schedules speculative queries as the transcript changes. A stale preview
 * can remain visible while its replacement is pending, but only a current
 * preview can trigger spoken confirmation.
 */
export function createVoiceDrafts(
  generate: Generate,
  initial: VoiceContext,
  send: (message: VoiceProgress) => void,
) {
  const session = new AbortController();
  const scheduler = createDraftScheduler(predict);
  let recording: Recording = {transcript: ''};

  async function predict(source: string, signal: AbortSignal) {
    const input = {
      ...initial,
      transcript: source,
      previousDraft: recording.previousDraft,
    };
    const result = await generate(input, signal, 'draft');

    if (signal.aborted || result.type !== 'result') {
      return null;
    }

    const stale = source !== recording.transcript;
    const immediateConfirmation =
      !stale && scheduler.isRecording() && result.immediateConfirmation;
    send({type: 'draft', stale, query: result.query, immediateConfirmation});
    recording = {...recording, previousDraft: result.query};
    return result.query;
  }

  function revise(transcript: string) {
    const next = transcript.trim().replaceAll(/\s+/g, ' ');

    if (recording.transcript === next) {
      return false;
    }

    recording = {...recording, transcript: next};
    send({type: 'transcript', text: next});
    return true;
  }

  /**
   * Pass the full transcript so far. Changes update the preview immediately
   * and restart the delay before the next prediction.
   */
  function partial(transcript: string) {
    if (!scheduler.isRecording() || !revise(transcript)) {
      return;
    }

    scheduler.schedule(recording.transcript);
  }

  /**
   * Await a matching draft, even if it is still running. Generate a fresh
   * query if the draft failed or the transcript, filter or location changed.
   */
  async function final(transcript: string, context: VoiceContext): Promise<VoiceResult> {
    revise(transcript);

    const text = recording.transcript;
    const prediction = scheduler.finish(
      text && sameContext(initial, context) ? text : undefined,
    );

    if (!text) {
      return {type: 'error', message: 'No speech detected. Try again.'};
    }

    const query = await prediction;
    session.signal.throwIfAborted();

    if (query) {
      return {type: 'result', query};
    }

    const input = {...context, transcript: text, previousDraft: recording.previousDraft};
    const result = await generate(input, session.signal, 'final');
    return result.type === 'result' ? {type: 'result', query: result.query} : result;
  }

  /**
   * Cancel scheduled previews, pending drafts and any final request.
   */
  function close() {
    scheduler.finish();
    session.abort();
  }

  return {partial, final, close};
}
