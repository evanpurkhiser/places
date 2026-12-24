import {useRef, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {Check, LoaderCircle, Mic, X} from 'lucide-react';

import {AnimatedWords} from '../AnimatedWords.tsx';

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
  processing: 'Building search',
};

function VoiceIcon({state}: {state: State}) {
  if (state === 'idle') {
    return <Mic size={18} />;
  }

  if (state === 'recording') {
    return <Check size={18} />;
  }

  return <LoaderCircle size={18} className={styles.spinner} />;
}

function VoiceButton({voice}: {voice: VoiceSearch}) {
  const {state} = voice;
  const busy = voiceClickAction(state, null) === 'ignore';
  const pointerStart = useRef<State | null>(null);

  function handleClick() {
    const action = voiceClickAction(state, pointerStart.current);
    pointerStart.current = null;

    if (action !== 'ignore') {
      void voice[action]();
    }
  }

  return (
    <Button
      type="button"
      className={styles.control}
      title={
        state === 'idle' ? 'Tap to record, then tap the checkmark to search' : undefined
      }
      aria-label={labels[state]}
      aria-busy={busy}
      disabled={busy}
      onPointerDown={() => {
        pointerStart.current = state;
      }}
      onPointerCancel={() => {
        pointerStart.current = null;
      }}
      onClick={handleClick}
    >
      <span className={styles.icon}>
        <VoiceIcon state={state} />
      </span>
    </Button>
  );
}

function CancelVoiceButton({onClick}: {onClick: () => void}) {
  return (
    <Button
      className={styles.control}
      aria-label="Cancel voice search"
      title="Cancel voice search"
      onClick={onClick}
    >
      <X size={18} />
    </Button>
  );
}

function VoiceStatus({voice}: {voice: VoiceSearch}) {
  const {state, preview} = voice;

  return (
    <div className={styles.status}>
      {state === 'recording' && !preview.text && (
        <span className={styles.listening}>Listening…</span>
      )}
      {preview.text && (
        <span className={styles.transcript}>
          <span>
            <AnimatedWords>{preview.text}</AnimatedWords>
          </span>
        </span>
      )}
      {preview.query && (
        <code className={styles.draft} data-stale={preview.stale}>
          <AnimatedWords>{preview.query}</AnimatedWords>
        </code>
      )}
      {state === 'activating' && <span>{labels[state]}</span>}
    </div>
  );
}

interface VoiceControlsProps {
  voice: VoiceSearch;
  idleAction: ReactNode;
}

export function VoiceControls({voice, idleAction}: VoiceControlsProps) {
  const idle = voice.state === 'idle';
  const status = voice.state === 'recording' ? 'Listening' : labels[voice.state];

  return (
    <>
      <VoiceButton voice={voice} />
      {idle ? idleAction : <CancelVoiceButton onClick={voice.cancel} />}
      <span role="status" className={styles.announcement}>
        {idle ? '' : status}
      </span>
      <VoiceStatus voice={voice} />
    </>
  );
}
