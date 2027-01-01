import {Hono} from 'hono';

import type {RequestContext} from '../context.ts';

import {catalogApi} from './catalog.ts';
import {importApi} from './imports.ts';
import {transitApi} from './transit.ts';
import {voiceApi} from './voice.ts';

export const api = new Hono<{Variables: RequestContext}>();

api.route('/imports', importApi);
api.route('/catalog', catalogApi);
api.route('/layers/transit', transitApi);
api.route('/voice', voiceApi);
