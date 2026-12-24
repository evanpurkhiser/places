import {useLayoutEffect, useRef, useState} from 'react';

import {
  voiceQueryLimit,
  type VoiceContext,
  type VoiceProgress,
} from '@places/common/contract/voice';

import {createRecording, type RecordingState} from './recording.ts';

export type VoiceSearch = ReturnType<typeof useVoiceSearch>;
type Recording = ReturnType<typeof createRecording>;

interface VoiceOptions extends VoiceContext {
  onQuery: (query: string) => void;
}

interface Preview {
  text: string;
  query?: string;
  stale?: boolean;
}

function errorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Microphone blocked. Allow microphone access in Website Settings and try again.';
  }

  return error instanceof Error ? error.message : 'Voice search failed.';
}

export function useVoiceSearch(options: VoiceOptions) {
  const {currentQuery, referencePoint, onQuery} = options;
  const [state, setState] = useState<RecordingState | 'idle'>('idle');
  const [preview, setPreview] = useState<Preview>({text: ''});
  const [error, setError] = useState('');
  const recording = useRef<Recording | null>(null);
  const location = useRef(referencePoint);

  useLayoutEffect(() => {
    location.current = referencePoint;
  }, [referencePoint]);

  function reset() {
    recording.current = null;
    setPreview({text: ''});
    setState('idle');
  }

  function cancel() {
    setError('');
    const session = recording.current;

    if (session) {
      reset();
      session.cancel();
    }
  }

  useLayoutEffect(() => cancel, [currentQuery]);

  function onProgress(event: VoiceProgress) {
    if (event.type === 'transcript') {
      setPreview(previous => ({...previous, text: event.text, stale: true}));
      return;
    }

    setPreview(previous => ({...previous, query: event.query, stale: event.stale}));
  }

  async function start() {
    if (recording.current) {
      return;
    }

    if (currentQuery.trim().length > voiceQueryLimit) {
      setError('Shorten the current query before using voice search.');
      return;
    }

    setError('');
    let session: Recording | null = null;

    try {
      session = createRecording({
        onState: setState,
        onProgress,
        getContext: () => ({currentQuery, referencePoint: location.current}),
      });
      recording.current = session;
      const query = await session.start();

      if (query && recording.current === session) {
        onQuery(query);
      }
    } catch (cause) {
      if (recording.current === session) {
        setError(errorMessage(cause));
      }
    } finally {
      if (recording.current === session) {
        reset();
      }
    }
  }

  function stop() {
    recording.current?.stop();
  }

  function resume() {
    recording.current?.resume();
  }

  return {state, preview, error, start, stop, resume, cancel};
}
