import {useRef} from 'react';

import {Button} from '@base-ui/react/button';
import {LoaderCircle, Mic, Square, X} from 'lucide-react';

import type {VoiceSearch} from './use-voice-search.ts';
import styles from './VoiceSearch.module.css';

type State = VoiceSearch['state'];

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

const labels = {
  idle: 'Search by voice',
  starting: 'Waiting for microphone',
  loading: 'Starting audio',
  activating: 'Tap to enable audio',
  recording: 'Stop recording and search',
  full: '30-second limit reached · Tap to search',
  processing: 'Building search',
};

export function VoiceButton({voice}: {voice: VoiceSearch}) {
  const {state} = voice;
  const pointerStart = useRef<State | null>(null);

  return (
    <Button
      type="button"
      className={styles.trigger}
      title={state === 'idle' ? 'Tap to record, then tap stop to search' : undefined}
      aria-label={labels[state]}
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
          voice.resume();
        } else if (action === 'start') {
          void voice.start();
        } else if (action === 'stop') {
          voice.stop();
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
      </span>
    </Button>
  );
}

export function CancelVoiceButton({onClick}: {onClick: () => void}) {
  return (
    <Button
      className={styles.cancel}
      aria-label="Cancel voice search"
      title="Cancel voice search"
      onClick={onClick}
    >
      <X size={18} />
    </Button>
  );
}

export function VoiceStatus({voice}: {voice: VoiceSearch}) {
  const {state, preview} = voice;

  return (
    <div className={styles.status} role="status">
      {state === 'recording' && !preview.text && (
        <span className={styles.listening}>Listening…</span>
      )}
      {preview.text && <span>{preview.text}</span>}
      {preview.query && (
        <code className={styles.draft} data-stale={preview.stale}>
          {preview.query}
        </code>
      )}
      {(state === 'activating' || state === 'full') && <span>{labels[state]}</span>}
    </div>
  );
}
