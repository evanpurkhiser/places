import {z} from 'zod';

import type {Point} from '@places/common/filter-engine/values/geographic-point';

const key = 'places.lastLocation';

const coordinates = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export function readLastLocation(): Point | null {
  try {
    const stored = localStorage.getItem(key);

    if (!stored) {
      return null;
    }

    const [longitude, latitude] = coordinates.parse(JSON.parse(stored));
    return {longitude, latitude};
  } catch {
    // Storage may be blocked or contain invalid coordinates.
    return null;
  }
}

export function saveLastLocation({longitude, latitude}: Point) {
  try {
    localStorage.setItem(key, JSON.stringify([longitude, latitude]));
  } catch {
    // Live positioning still works when storage is unavailable.
  }
}
