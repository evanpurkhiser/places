import {useLayoutEffect, useRef, useState} from 'react';

import {voiceQueryLimit, type VoiceContext} from '@places/common/contract/voice';

import {createRecording, type RecordingState} from './voice-recording.ts';

export type VoiceSearch = ReturnType<typeof useVoiceSearch>;

export function useVoiceSearch({
  currentQuery,
  referencePoint,
  onQuery,
  onError,
}: VoiceContext & {
  onQuery: (query: string) => void;
  onError: (error: string) => void;
}) {
  const [state, setState] = useState<RecordingState | 'idle'>('idle');
  const [preview, setPreview] = useState<{text: string; query?: string; stale?: boolean}>(
    {text: ''},
  );
  const recording = useRef<ReturnType<typeof createRecording> | null>(null);
  const location = useRef(referencePoint);

  useLayoutEffect(() => {
    location.current = referencePoint;
  }, [referencePoint]);

  useLayoutEffect(
    () => () => {
      recording.current?.cancel();
      recording.current = null;
    },
    [currentQuery],
  );

  async function start() {
    if (currentQuery.trim().length > voiceQueryLimit) {
      onError('Shorten the current query before using voice search.');
      return;
    }

    onError('');

    try {
      const session = createRecording({
        onState: setState,
        onProgress(event) {
          setPreview(previous =>
            event.type === 'transcript'
              ? {text: event.text, query: previous.query, stale: true}
              : {text: previous.text, query: event.query, stale: event.stale},
          );
        },
        getContext: () => ({currentQuery, referencePoint: location.current}),
      });
      recording.current = session;
      const query = await session.start();

      if (query && recording.current === session) {
        onQuery(query);
      }
    } catch (error) {
      if (
        !recording.current &&
        error instanceof DOMException &&
        error.name === 'AbortError'
      ) {
        return;
      }

      onError(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Microphone blocked. Allow microphone access in Website Settings and try again.'
          : error instanceof Error
            ? error.message
            : 'Voice search failed.',
      );
    } finally {
      recording.current = null;
      setPreview({text: ''});
      setState('idle');
    }
  }

  return {
    state,
    preview,
    start,
    stop: () => recording.current?.stop(),
    resume: () => recording.current?.resume(),
    cancel() {
      recording.current?.cancel();
      recording.current = null;
    },
  };
}
