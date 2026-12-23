import {useLayoutEffect, useRef, useState} from 'react';

import {voiceQueryLimit, type VoiceSubmission} from '@places/common/contract/voice';
import {LoaderCircle, Mic, Square} from 'lucide-react';

import {createRecording, type RecordingState} from './voice-recording.ts';
import styles from './VoiceSearch.module.css';

type State = 'idle' | RecordingState;

export function voiceClickAction(
  state: State,
  pointerStart: State | null,
  detail: number,
) {
  // Safari may accept audio activation only on the click following pointerup.
  if (state === 'starting' || state === 'activating') {
    return 'resume';
  }

  if (pointerStart !== null || detail !== 0) {
    return 'ignore';
  }

  if (state === 'idle') {
    return 'start';
  }

  return state === 'recording' ? 'stop' : 'cancel';
}

export function VoiceSearch({
  currentQuery,
  referencePoint,
  onQuery,
  onError,
}: VoiceSubmission & {
  onQuery: (query: string) => void;
  onError: (error: string) => void;
}) {
  const [state, setState] = useState<State>('idle');
  const recording = useRef<ReturnType<typeof createRecording> | null>(null);
  const pointerStart = useRef<State | null>(null);
  const pressedAt = useRef<number | null>(null);
  const location = useRef(referencePoint);

  useLayoutEffect(() => {
    location.current = referencePoint;
  }, [referencePoint]);

  useLayoutEffect(
    () => () => {
      recording.current?.cancel();
      recording.current = null;
      pressedAt.current = null;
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
        isHolding: () => pressedAt.current !== null,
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
      pressedAt.current = null;
      setState('idle');
    }
  }

  const label = {
    idle: 'Search by voice',
    starting: 'Waiting for microphone',
    activating: 'Tap to enable audio',
    recording: 'Stop recording and search',
    processing: 'Building search',
  }[state];

  return (
    <button
      type="button"
      className={styles.trigger}
      title={state === 'idle' ? 'Tap to talk or hold while speaking' : label}
      aria-label={label}
      aria-busy={state === 'starting' || state === 'processing'}
      onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) {
          return;
        }

        pointerStart.current = state;

        if (state === 'activating') {
          return;
        }

        if (state === 'starting' || state === 'processing') {
          recording.current?.cancel();
          return;
        }

        if (state !== 'idle') {
          return;
        }

        event.currentTarget.setPointerCapture(event.pointerId);
        pressedAt.current = event.timeStamp;
        void start();
      }}
      onPointerUp={event => {
        if (!event.isPrimary || event.button !== 0) {
          return;
        }

        if (pointerStart.current === 'activating') {
          return;
        }

        const started = pressedAt.current;
        pressedAt.current = null;

        if (started !== null && event.timeStamp - started < 350) {
          return;
        }

        recording.current?.stop();
      }}
      onPointerCancel={() => {
        pointerStart.current = null;
        pressedAt.current = null;
        recording.current?.cancel();
      }}
      onClick={event => {
        const action = voiceClickAction(state, pointerStart.current, event.detail);
        pointerStart.current = null;

        if (action === 'resume') {
          recording.current?.resume();
        } else if (action === 'start') {
          void start();
        } else if (action === 'stop') {
          recording.current?.stop();
        } else if (action === 'cancel') {
          recording.current?.cancel();
        }
      }}
    >
      {state === 'idle' ? (
        <Mic size={18} />
      ) : state === 'recording' ? (
        <Square size={17} fill="red" stroke="red" />
      ) : (
        <>
          <LoaderCircle size={18} className={styles.spinner} />
          <span className={styles.status} role="status">
            {label}
            {state !== 'activating' && ' · Tap to cancel'}
          </span>
        </>
      )}
    </button>
  );
}
