import {afterEach, expect, it, vi} from 'vitest';

import {readLastLocation, saveLastLocation} from './last-location.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('restores the latest fix across map loads', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });

  expect(readLastLocation()).toBeNull();
  saveLastLocation({longitude: -74, latitude: 40});
  saveLastLocation({longitude: 0, latitude: 51.5});
  expect(readLastLocation()).toEqual({longitude: 0, latitude: 51.5});
});

it.each(['bad JSON', '[181,0]', '[0,-91]', '[null,0]'])(
  'falls back to the default center for %s',
  value => {
    vi.stubGlobal('localStorage', {getItem: () => value});
    expect(readLastLocation()).toBeNull();
  },
);
