import {describe, expect, it} from 'vitest';

import {placesInBounds} from './query.ts';
import {
  countPlaceTags,
  scoreTagSuggestions,
  sortPlaceTags,
  sortTagsByUsage,
} from './tag-ranking.ts';

describe('search tag ordering', () => {
  const tags = ['arcade', 'bakery', 'bar', 'cafe', 'gallery', 'park', 'zoo'].map(
    name => ({id: name, name}),
  );
  const places = [
    {longitude: 0, tagIds: ['cafe', 'bar']},
    {longitude: 0, tagIds: ['cafe', 'bakery']},
    {longitude: 20, tagIds: ['bar', 'gallery', 'park']},
    {longitude: 20, tagIds: ['bar', 'gallery', 'bakery']},
    {longitude: 20, tagIds: ['bar']},
  ].map(({longitude, tagIds}) => ({
    coordinates: {longitude, latitude: 0},
    tags: tagIds.map(id => ({id})),
  }));

  it.each([
    [-10, 10, ['cafe', 'bar', 'bakery', 'gallery', 'park', 'arcade', 'zoo']],
    [10, 30, ['bar', 'gallery', 'bakery', 'park', 'cafe', 'arcade', 'zoo']],
    [30, 50, ['bar', 'bakery', 'cafe', 'gallery', 'park', 'arcade', 'zoo']],
  ])('ranks tags for viewport %d to %d', (west, east, expected) => {
    const visible = placesInBounds(places, {west, east, north: 10, south: -10});
    const ranked = sortTagsByUsage(tags, countPlaceTags(visible), countPlaceTags(places));

    expect(ranked.map(tag => tag.name)).toEqual(expected);
  });
});

describe('scoreTagSuggestions', () => {
  const cafe = {id: 'cafe'};
  const patio = {id: 'patio'};
  const wifi = {id: 'wifi'};
  const bakery = {id: 'bakery'};
  const counts = new Map([
    ['cafe', 4],
    ['patio', 1],
  ]);

  it('weights a partial match by the inverse frequency of the shared tag', () => {
    const places = [{tags: [cafe, bakery]}, {tags: [patio, wifi]}];

    expect(scoreTagSuggestions([cafe, patio], places, counts)).toEqual(
      new Map([
        ['bakery', 0.25],
        ['wifi', 1],
      ]),
    );
  });

  it('squares the combined overlap before accumulating scores across places', () => {
    const places = [{tags: [cafe, patio, wifi]}, {tags: [cafe, wifi]}, {tags: [bakery]}];

    expect(scoreTagSuggestions([cafe, patio], places, counts)).toEqual(
      new Map([['wifi', 2.5]]),
    );
  });
});

describe('place tag suggestions', () => {
  const tags = ['bakery', 'cafe', 'patio', 'wifi', 'brunch', 'bar'].map(id => ({
    id,
    name: id,
  }));
  const places = [
    ['cafe', 'patio', 'wifi'],
    ['cafe', 'patio', 'wifi', 'brunch'],
    ['cafe', 'bakery'],
    ['cafe', 'bakery'],
    ['patio', 'bakery'],
    ['bar'],
  ].map(ids => ({tags: ids.map(id => ({id}))}));

  function rank(...ids: string[]) {
    const selected = ids.map(id => ({id}));
    return sortPlaceTags(tags, selected, places, countPlaceTags(places)).map(
      tag => tag.id,
    );
  }

  it('pins checked tags and rewards overlap with multiple selections', () => {
    expect(rank('patio', 'cafe')).toEqual([
      'cafe',
      'patio',
      'wifi',
      'brunch',
      'bakery',
      'bar',
    ]);
  });

  it('ranks partial matches even when no place has the whole selection', () => {
    expect(rank('wifi', 'bar')).toEqual([
      'wifi',
      'bar',
      'cafe',
      'patio',
      'brunch',
      'bakery',
    ]);
  });

  it('uses overall popularity when the selected tag has no companions', () => {
    expect(rank('bar')).toEqual(['bar', 'cafe', 'bakery', 'patio', 'wifi', 'brunch']);
  });

  it('uses overall popularity for an untagged place', () => {
    expect(rank()).toEqual(['cafe', 'bakery', 'patio', 'wifi', 'bar', 'brunch']);
  });
});
