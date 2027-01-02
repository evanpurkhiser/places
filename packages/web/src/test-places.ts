import type {Place} from './catalog.ts';

export const cafe: Place = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Cafe',
  formattedAddress: 'New York',
  googlePlaceId: 'cafe',
  createdAt: '2026-01-01',
  coordinates: {longitude: 0, latitude: 0},
  userNote: null,
  timeZone: null,
  businessStatus: null,
  hoursWeeklyOpen: null,
  tags: [],
  sources: [],
  savedBy: [],
};

export const bakery = {
  ...cafe,
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Bakery',
};

export const tag = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'coffee',
  icon: null,
  namespaceId: null,
  description: null,
  archived: false,
};
