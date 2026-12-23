import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';

import {voiceQueryLimit, type VoiceSubmission} from '@places/common/contract/voice';
import {LoaderCircle, Mic, Square, X} from 'lucide-react';

import {createRecording, type RecordingState} from './voice-recording.ts';
import styles from './VoiceSearch.module.css';

type State = 'idle' | RecordingState;

export function voiceClickAction(state: State, pointerStart: State | null) {
  // Permission and the first audio frame can arrive during a tap.
  if (pointerStart !== null && pointerStart !== state) {
    return 'ignore';
  }

  switch (state) {
    case 'idle':
      return 'start';
    case 'activating':
      return 'resume';
    case 'recording':
    case 'full':
      return 'stop';
    case 'starting':
    case 'loading':
    case 'processing':
      return 'ignore';
  }
}

export function VoiceSearch({
  currentQuery,
  referencePoint,
  onQuery,
  onError,
  filterMenu,
}: VoiceSubmission & {
  onQuery: (query: string) => void;
  onError: (error: string) => void;
  filterMenu: ReactNode;
}) {
  const [state, setState] = useState<State>('idle');
  const recording = useRef<ReturnType<typeof createRecording> | null>(null);
  const pointerStart = useRef<State | null>(null);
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
        submission: () => ({currentQuery, referencePoint: location.current}),
      });
      recording.current = session;
      const query = await session.start();

      if (query && recording.current === session) {
        onQuery(query);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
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
      setState('idle');
    }
  }

  const label = {
    idle: 'Search by voice',
    starting: 'Waiting for microphone',
    loading: 'Starting audio',
    activating: 'Tap to enable audio',
    recording: 'Stop recording and search',
    full: '30-second limit reached · Tap to search',
    processing: 'Building search',
  }[state];

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        title={state === 'idle' ? 'Tap to record, then tap stop to search' : undefined}
        aria-label={label}
        aria-busy={state === 'starting' || state === 'loading' || state === 'processing'}
        onPointerDown={() => {
          pointerStart.current = state;
        }}
        onPointerCancel={() => {
          pointerStart.current = null;
        }}
        onClick={() => {
          const action = voiceClickAction(state, pointerStart.current);
          pointerStart.current = null;

          if (action === 'resume') {
            recording.current?.resume();
          } else if (action === 'start') {
            void start();
          } else if (action === 'stop') {
            recording.current?.stop();
          }
        }}
      >
        <span className={styles.icon}>
          {state === 'idle' ? (
            <Mic size={18} />
          ) : state === 'recording' || state === 'full' ? (
            <Square size={17} fill="red" stroke="red" />
          ) : (
            <LoaderCircle size={18} className={styles.spinner} />
          )}
          {(state === 'recording' || state === 'activating' || state === 'full') && (
            <span className={styles.status} role="status">
              {state === 'recording' ? 'Listening…' : label}
            </span>
          )}
        </span>
      </button>
      {state === 'idle' ? (
        filterMenu
      ) : (
        <button
          type="button"
          className={styles.cancel}
          aria-label="Cancel voice search"
          title="Cancel voice search"
          onClick={() => {
            recording.current?.cancel();
            recording.current = null;
          }}
        >
          <X size={18} />
        </button>
      )}
    </>
  );
}
