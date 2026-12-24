import type {
  VoiceContext,
  VoiceProgress,
  VoiceResult,
  VoiceResponse,
} from '@places/common/contract/voice';
import {voiceSampleRate} from '@places/common/voice-audio';
import OpenAI, {APIError} from 'openai';
import {OpenAIRealtimeWS} from 'openai/realtime/ws';
import type {RealtimeTranscriptionSessionAudioInput} from 'openai/resources/realtime/realtime';

import {createSpeechDetector} from './activity.ts';
import {createVoiceDrafts} from './drafts.ts';
import {createQueryGenerator, type VoiceQueryContext} from './query.ts';

export type {VoiceQueryContext} from './query.ts';

type SessionState =
  | {phase: 'connecting'}
  | {phase: 'recording'}
  | {phase: 'submitted'; context: VoiceContext}
  | {phase: 'generating'}
  | {phase: 'closed'};

const audioInput: RealtimeTranscriptionSessionAudioInput = {
  format: {type: 'audio/pcm', rate: voiceSampleRate},
  transcription: {model: 'gpt-live-transcribe', delay: 'minimal'},
  turn_detection: null,
};

/**
 * Streams decoded audio to Realtime and sends transcript and filter previews
 * to the browser. Speech detection gates previews and suppresses spoken
 * confirmation while the user is still talking.
 */
export function createVoiceSearch(
  key: string,
  context: VoiceQueryContext,
  initial: VoiceContext,
  send: (message: VoiceResponse) => void,
) {
  const client = new OpenAI({apiKey: key, maxRetries: 0});
  const stream = new OpenAIRealtimeWS({intent: 'transcription'}, client);
  const speech = createSpeechDetector();
  const drafts = createVoiceDrafts(
    createQueryGenerator(client, context),
    initial,
    sendProgress,
  );

  let state: SessionState = {phase: 'connecting'};
  let transcript = '';

  function isTranscribing() {
    return state.phase !== 'generating' && state.phase !== 'closed';
  }

  function sendProgress(message: VoiceProgress) {
    if (
      message.type === 'draft' &&
      message.immediateConfirmation &&
      (speech.getActivity() === 'speaking' || state.phase !== 'recording')
    ) {
      send({...message, immediateConfirmation: false});
      return;
    }

    send(message);
  }

  /**
   * Cancel transcription and query generation without sending a result.
   */
  function close() {
    if (state.phase === 'closed') {
      return;
    }

    const closeStream = isTranscribing();
    state = {phase: 'closed'};
    drafts.close();

    if (closeStream) {
      stream.close();
    }
  }

  function finish(message: VoiceResult) {
    if (state.phase === 'closed') {
      return;
    }

    close();
    send(message);
  }

  function fail(code?: string | null, id?: string | null) {
    if (state.phase === 'closed') {
      return;
    }

    console.error('Voice search failed', {
      stage: state.phase === 'generating' ? 'query' : 'transcription',
      code,
      id,
    });
    finish({type: 'error', message: 'Voice search failed. Try again.'});
  }

  stream.on('error', event => {
    if (isTranscribing()) {
      fail(event.error?.code, event.event_id);
    }
  });
  stream.socket.on('close', () => {
    if (isTranscribing()) {
      fail();
    }
  });
  stream.socket.on('open', () => {
    if (state.phase !== 'connecting') {
      return;
    }

    const session = {type: 'transcription' as const, audio: {input: audioInput}};
    stream.send({type: 'session.update', session});
  });
  stream.on('session.updated', () => {
    if (state.phase === 'connecting') {
      state = {phase: 'recording'};
      send({type: 'ready'});
    }
  });
  stream.on('conversation.item.input_audio_transcription.failed', event => {
    if (isTranscribing()) {
      fail(event.error.code, event.event_id);
    }
  });
  stream.on('conversation.item.input_audio_transcription.delta', event => {
    if (!isTranscribing() || !event.delta) {
      return;
    }

    transcript += event.delta;

    if (speech.getActivity() !== 'silent') {
      drafts.partial(transcript);
    }
  });
  stream.on('conversation.item.input_audio_transcription.completed', event => {
    if (state.phase !== 'submitted') {
      return;
    }

    const {context: submitted} = state;
    state = {phase: 'generating'};
    stream.close();
    void drafts.final(event.transcript, submitted).then(finish, queryFailed);
  });

  function queryFailed(error: unknown) {
    if (error instanceof APIError) {
      fail(error.code, error.requestID);
      return;
    }

    fail();
  }

  /**
   * Stream one 40 ms PCM frame in order and update speech detection.
   */
  function append(data: ArrayBufferLike) {
    if (state.phase !== 'recording') {
      return;
    }

    speech.append(new Int16Array(data));
    stream.send({
      type: 'input_audio_buffer.append',
      audio: Buffer.from(data).toString('base64'),
    });
  }

  /**
   * Commit the audio after the last frame. The final query uses the filter
   * and reference point captured at submission. Silence yields an error.
   */
  function submit(value: VoiceContext) {
    if (state.phase !== 'recording') {
      return;
    }

    if (speech.getActivity() === 'silent') {
      finish({type: 'error', message: 'No speech detected. Try again.'});
      return;
    }

    state = {phase: 'submitted', context: value};
    stream.send({type: 'input_audio_buffer.commit'});
  }

  return {close, append, submit};
}
