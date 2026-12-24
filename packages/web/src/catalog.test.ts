import {catalogPlaceTag} from '@places/common/contract/catalog';
import {expect, it, vi} from 'vitest';

import {createCatalogReader} from './catalog.ts';

const cafe = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Cafe',
  formattedAddress: 'New York',
  googlePlaceId: 'cafe',
  createdAt: '2026-01-01',
  coordinates: '0101000020E6100000C74B3789418052C077BE9F1A2F5D4440',
  userNote: null,
  timeZone: null,
  businessStatus: null,
  hoursWeeklyOpen: null,
};

const bakery = {...cafe, id: '00000000-0000-4000-8000-000000000002', name: 'Bakery'};

const tag = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'coffee',
  icon: null,
  namespaceId: null,
  description: null,
  archived: false,
};

const link = {placeId: cafe.id, tagId: tag.id, note: null};

function reader() {
  return createCatalogReader({
    tags: [tag],
    namespaces: [],
    sources: [],
    place_sources: [],
    users: [],
    place_saves: [],
  });
}

it('retains unrelated places across tag assignments, note edits and removals', () => {
  const read = reader();
  const rows = [cafe, bakery];
  const before = read(rows, [link])!;
  const added = read(rows, [link, {...link, placeId: bakery.id}])!;

  expect(added.places.get(cafe.id)).toBe(before.places.get(cafe.id));
  expect(added.places.get(bakery.id)?.tags).toEqual([{...tag, note: null}]);
  expect(added.tags).toBe(before.tags);

  const updated = read(rows, [{...link, note: 'Espresso'}])!;
  expect(updated.places.get(cafe.id)?.tags[0]?.note).toBe('Espresso');
  expect(updated.places.get(bakery.id)?.tags).toEqual([]);
});

it('reuses the other places when a place changes or disappears', () => {
  const read = reader();
  const before = read([cafe, bakery], [link])!;
  const updated = read([{...cafe, userNote: 'Patio'}, bakery], [link])!;

  expect(updated.places.get(cafe.id)?.userNote).toBe('Patio');
  expect(updated.places.get(bakery.id)).toBe(before.places.get(bakery.id));

  const remaining = read([bakery], [])!;
  expect([...remaining.places.keys()]).toEqual([bakery.id]);
  expect(remaining.places.get(bakery.id)).toBe(before.places.get(bakery.id));
});

it('validates only new or replaced tag assignments', () => {
  const read = reader();
  const rows = [cafe, bakery];
  const first = {...link};
  const second = {...link, placeId: bakery.id};
  using parse = vi.spyOn(catalogPlaceTag, 'safeParse');

  read(rows, [first]);
  read(rows, [first, second]);
  read(rows, [second]);
  read(rows, [{...second, note: 'Espresso'}]);

  expect(parse).toHaveBeenCalledTimes(3);
});

it('requests snapshot fallback for invalid assignments even before places load', () => {
  expect(reader()([], [{...link, tagId: 'invalid'}])).toBeNull();
});
