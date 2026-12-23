import {
  voiceSampleRate,
  type VoiceContext,
  type VoiceResult,
  type VoiceResponse,
} from '@places/common/contract/voice';
import OpenAI, {APIError} from 'openai';
import {OpenAIRealtimeWS} from 'openai/realtime/ws';

import type {Context} from '../filter-engine/context.ts';

import {createSpeechDetector} from './voice-activity.ts';
import {createVoiceDrafts} from './voice-drafts.ts';
import {createQueryGenerator} from './voice-query.ts';

export function createVoiceSearch(
  key: string,
  names: string[],
  context: Context,
  initial: VoiceContext,
  send: (message: VoiceResponse) => void,
) {
  const client = new OpenAI({apiKey: key, maxRetries: 0});
  const stream = new OpenAIRealtimeWS({intent: 'transcription'}, client);
  const detect = createSpeechDetector();
  let speaking = false;
  const drafts = createVoiceDrafts(
    createQueryGenerator(client, names, context),
    initial,
    message => {
      if (
        message.type === 'draft' &&
        message.immediateConfirmation &&
        (speaking || submitted)
      ) {
        send({...message, immediateConfirmation: false});
        return;
      }

      send(message);
    },
  );
  let heardSpeech = false;
  let transcript = '';
  let submitted: VoiceContext | undefined;
  let closed = false;
  let finalized = false;

  function close() {
    if (closed) {
      return;
    }

    closed = true;
    drafts.close();
    if (!finalized) {
      stream.close();
    }
  }

  function finish(message: VoiceResult) {
    if (closed) {
      return;
    }

    close();
    send(message);
  }

  function fail(code?: string | null, id?: string | null) {
    if (closed) {
      return;
    }

    console.error('Voice search failed', {
      stage: finalized ? 'query' : 'transcription',
      code,
      id,
    });
    finish({type: 'error', message: 'Voice search failed. Try again.'});
  }

  stream.on('error', event => {
    if (!finalized) {
      fail(event.error?.code, event.event_id);
    }
  });
  stream.socket.on('close', () => {
    if (!finalized) {
      fail();
    }
  });
  stream.socket.on('open', () => {
    stream.send({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: {type: 'audio/pcm', rate: voiceSampleRate},
            transcription: {model: 'gpt-live-transcribe', delay: 'minimal'},
            turn_detection: null,
          },
        },
      },
    });
  });
  stream.on('session.updated', () => {
    if (!closed) {
      send({type: 'ready'});
    }
  });
  stream.on('conversation.item.input_audio_transcription.failed', event => {
    if (!finalized) {
      fail(event.error.code, event.event_id);
    }
  });
  stream.on('conversation.item.input_audio_transcription.delta', event => {
    if (closed || finalized || !event.delta) {
      return;
    }

    transcript += event.delta;

    if (heardSpeech) {
      drafts.partial(transcript);
    }
  });
  stream.on('conversation.item.input_audio_transcription.completed', event => {
    if (closed || finalized || !submitted) {
      return;
    }

    finalized = true;
    stream.close();
    void drafts.final(event.transcript, submitted).then(finish, (error: unknown) => {
      if (error instanceof APIError) {
        fail(error.code, error.requestID);
        return;
      }

      fail();
    });
  });

  return {
    close,
    append(data: ArrayBufferLike) {
      speaking = detect(new Int16Array(data));
      heardSpeech ||= speaking;
      stream.send({
        type: 'input_audio_buffer.append',
        audio: Buffer.from(data).toString('base64'),
      });
    },
    submit(value: VoiceContext) {
      if (!heardSpeech) {
        finish({type: 'error', message: 'No speech detected. Try again.'});
        return;
      }

      submitted = value;
      stream.send({type: 'input_audio_buffer.commit'});
    },
  };
}
