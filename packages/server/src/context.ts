import type {PgBoss} from 'pg-boss';

import type {Config} from './config.ts';
import type {Database} from './db/index.ts';
import type {GooglePlaces} from './services/google/index.ts';
import type {createLayerService} from './services/layers.ts';

export interface Context {
  config: Config;
  db: Database;
  jobs: PgBoss;
  google: GooglePlaces;
}

export interface RequestContext extends Context {
  userId: string;
}

export interface HttpContext extends RequestContext {
  layers: ReturnType<typeof createLayerService>;
}
