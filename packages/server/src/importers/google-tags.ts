import type {GoogleMetadata} from '@places/common/contract/place';
import {eq} from 'drizzle-orm';
import type OpenAI from 'openai';

import type {GoogleTaggingConfig} from '../config/google.ts';
import type {Database} from '../db/index.ts';
import {namespaces, tags} from '../db/schema.ts';
import {prepareGoogleTags} from '../services/google/tagging.ts';

export function createGoogleTagger(
  db: Database,
  openai: OpenAI,
  config: GoogleTaggingConfig,
) {
  return async (metadata: GoogleMetadata) => {
    const [activeTags, groups] = await Promise.all([
      db.select().from(tags).where(eq(tags.archived, false)),
      db.select().from(namespaces),
    ]);
    const {automatic, predict} = prepareGoogleTags(
      {tags: activeTags, namespaces: groups},
      config,
    );
    const predicted = await predict(openai, metadata).catch((error: unknown) => {
      console.warn(
        'Google Maps tagging failed. Saving with automatic and explicit tags.',
        error instanceof Error ? error.name : 'Unknown error',
      );
      return [];
    });

    return [...automatic, ...predicted].map(tag => ({tagId: tag.id}));
  };
}

export type GoogleTagger = ReturnType<typeof createGoogleTagger>;
