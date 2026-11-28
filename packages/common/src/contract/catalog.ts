import {z} from 'zod';

import {namespace} from './namespace.ts';
import {parseWeeklyHours, place, placeSource, placeTag} from './place.ts';
import {instagramSource, instagramSourceData, sourceType} from './source.ts';
import {tag} from './tag.ts';
import {publicUser} from './user.ts';

export {publicUser as catalogUser};

export const catalogPlace = place
  .pick({
    id: true,
    googlePlaceId: true,
    name: true,
    formattedAddress: true,
    coordinates: true,
    userNote: true,
  })
  .extend({
    coordinates: z.string(),
    createdAt: z.string(),
    businessStatus: place.shape.businessStatus.default(null),
    timeZone: place.shape.timeZone.default(null),
    hoursWeeklyOpen: z
      .union([
        place.shape.hoursWeeklyOpen,
        // Electric sends PostgreSQL's text representation; snapshots send tuples.
        z
          .string()
          .regex(/^\{(?:\[\d+,\d+\)(?:,\[\d+,\d+\))*)?\}$/)
          .transform(parseWeeklyHours),
      ])
      .default(null),
  });

export const catalogTag = tag.pick({
  id: true,
  name: true,
  namespaceId: true,
  icon: true,
  description: true,
  archived: true,
});

export const catalogNamespace = namespace.pick({
  id: true,
  name: true,
  icon: true,
  description: true,
});

export const catalogSource = instagramSource
  .pick({id: true, type: true, url: true, externalId: true, description: true})
  .extend({
    type: sourceType,
    data: z
      .object({
        username: instagramSourceData.shape.username,
        thumbnailUrl: instagramSourceData.shape.thumbnailUrl,
      })
      .nullable(),
  });

export const catalogPlaceTag = placeTag.pick({placeId: true, tagId: true});

export const catalogPlaceSource = placeSource
  .pick({placeId: true, sourceId: true, description: true})
  .extend({createdAt: z.string()});

export const catalogPlaceSave = z.object({
  placeId: z.uuid(),
  userId: z.uuid(),
  savedAt: z.string(),
});

export const catalogSnapshot = z.object({
  places: catalogPlace.array(),
  tags: catalogTag.array(),
  namespaces: catalogNamespace.array(),
  place_tags: catalogPlaceTag.array(),
  sources: catalogSource.array(),
  place_sources: catalogPlaceSource.array(),
  users: publicUser.array(),
  place_saves: catalogPlaceSave.array(),
});

export type CatalogSnapshot = z.infer<typeof catalogSnapshot>;
export type CatalogTag = z.infer<typeof catalogTag>;
