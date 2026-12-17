import type {Point} from '@places/common/filter-engine/values/geographic-point';

const key = 'places.lastLocation';

export function readLastLocation(): Point | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');

    if (!Array.isArray(value)) {
      return null;
    }

    const [longitude, latitude] = value;

    if (
      typeof longitude === 'number' &&
      Math.abs(longitude) <= 180 &&
      typeof latitude === 'number' &&
      Math.abs(latitude) <= 90
    ) {
      return {longitude, latitude};
    }
  } catch {
    // Storage can be blocked or contain invalid JSON.
  }

  return null;
}

export function saveLastLocation({longitude, latitude}: Point) {
  try {
    localStorage.setItem(key, JSON.stringify([longitude, latitude]));
  } catch {
    // Live positioning still works when storage is unavailable.
  }
}
