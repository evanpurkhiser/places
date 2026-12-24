const fastDraftLimit = 3;
const minFastDraftLength = 12;
const fastDelayMs = 180;
const standardDelayMs = 650;

type Predict = (source: string, signal: AbortSignal) => Promise<string | null>;

interface Prediction {
  source: string;
  controller: AbortController;
  query: Promise<string | null>;
}

type Pending =
  | {phase: 'waiting'; timer: NodeJS.Timeout}
  | {phase: 'ready'; source: string};

type State =
  | {phase: 'idle'; latest?: Prediction; pending?: Pending; started: number}
  | {phase: 'predicting'; latest: Prediction; pending?: Pending; started: number}
  | {phase: 'submitted'; latest?: Prediction};

/**
 * Keep one prediction in flight and one replaceable transcript. The debounce
 * runs alongside the prediction so either can finish first.
 */
export function createDraftScheduler(predict: Predict) {
  let state: State = {phase: 'idle', started: 0};

  /**
   * Only a recording that still accepts revisions can confirm a preview.
   */
  function isRecording() {
    return state.phase !== 'submitted';
  }

  function clearTimer() {
    if (state.phase !== 'submitted' && state.pending?.phase === 'waiting') {
      clearTimeout(state.pending.timer);
    }
  }

  function settled() {
    if (state.phase !== 'predicting') {
      return;
    }

    const {pending} = state;
    state = {...state, phase: 'idle'};

    if (pending?.phase === 'ready') {
      start(pending.source);
    }
  }

  function start(source: string) {
    if (state.phase === 'submitted') {
      return;
    }

    if (state.phase === 'predicting') {
      state = {...state, pending: {phase: 'ready', source}};
      return;
    }

    const controller = new AbortController();
    // A failed preview leaves the final request available.
    const query = predict(source, controller.signal).catch(() => null);
    const latest = {source, controller, query};
    state = {phase: 'predicting', latest, started: state.started + 1};
    void query.then(settled);
  }

  /**
   * Replace the pending transcript, even if its delay has already elapsed.
   */
  function schedule(source: string) {
    if (state.phase === 'submitted') {
      return;
    }

    clearTimer();

    if (source === state.latest?.source) {
      state = {...state, pending: undefined};
      return;
    }

    // Favor quick initial previews, then wait longer between revisions.
    const fast = state.started < fastDraftLimit && source.length >= minFastDraftLength;
    const delay = fast ? fastDelayMs : standardDelayMs;
    const timer = setTimeout(start, delay, source);
    state = {...state, pending: {phase: 'waiting', timer}};
  }

  /**
   * Reuse a matching prediction, even while it runs. Omit the source to
   * discard all work when the context changes or the recording closes.
   */
  function finish(source?: string) {
    clearTimer();
    const {latest} = state;

    if (latest && latest.source === source) {
      state = {phase: 'submitted', latest};
      return latest.query;
    }

    state = {phase: 'submitted'};
    latest?.controller.abort();
    return null;
  }

  return {schedule, finish, isRecording};
}
