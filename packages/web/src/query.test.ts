import {describe, expect, it} from 'vitest';

import {
  appendTagFilter,
  countPlaceTags,
  normalizeBounds,
  parseSearch,
  placesInBounds,
  resultBounds,
  scoreTagSuggestions,
  sortPlaceTags,
  sortTagsByUsage,
  withUserLocation,
} from './query.ts';

describe('live search parsing', () => {
  it.each(['', '   '])('accepts an empty search: %j', search => {
    expect(parseSearch(search)).toEqual({query: null, error: null});
  });

  it.each(['name[', 'name[coffee] OR', '(tag[cafe]', 'name["coffee'])(
    'returns local diagnostics for incomplete input: %s',
    search => {
      expect(parseSearch(search).error?.diagnostics[0]?.code).toBe('syntax');
    },
  );

  it.each([
    ['unknown[x]', 'unknown_filter'],
    ['tag[]', 'missing_argument'],
    ['tag[cafe, other:true]', 'unknown_argument'],
    ['name[>coffee]', 'invalid_operator'],
    ['location[point(1,2)]', 'invalid_value'],
    ['open[@now, in:1h]', 'invalid_value'],
    ['has[missing]', 'invalid_value'],
  ])('validates %s against the shared catalog', (input, code) => {
    expect(parseSearch(input).error?.diagnostics[0]?.code).toBe(code);
  });

  it.each([
    'color:bogus',
    'icon:abc',
    'opacity:1.1',
    'opacity:0x1',
    'variant:huge',
    'variant:large,variant:normal',
    'unknown:x',
  ])('rejects invalid attributes locally: %s', attributes => {
    const input = `(name[a] OR tag[cafe]){${attributes}}`;
    expect(parseSearch(input).error?.diagnostics[0]?.code).toBe('invalid_value');
  });

  it('accepts area attributes on location filters and their enclosing groups', () => {
    const query =
      '(tag[cafe] location[radius(@ref,1km)]{overlay:#3979de}){overlay:green}';
    expect(parseSearch(query).error).toBeNull();
    expect(parseSearch('tag[cafe]{overlay:red}').error?.diagnostics[0]?.code).toBe(
      'invalid_value',
    );
    expect(
      parseSearch('location[radius(@ref,1km)]{overlay:no}').error?.diagnostics[0]?.code,
    ).toBe('invalid_value');
  });

  it('identifies a duplicate attribute inside a group', () => {
    const input = '(name[a]{color:red, color:gold} OR tag[cafe]){color:blue}';
    expect(parseSearch(input).error?.diagnostics[0]).toMatchObject({
      message: 'Duplicate attribute: color',
      location: {start: {offset: input.indexOf('color:gold')}},
    });
  });

  it('points to the invalid literal inside a nested function', () => {
    const input = 'location[radius(@ref, 0km)]';
    const diagnostic = parseSearch(input).error?.diagnostics[0];

    expect(diagnostic).toMatchObject({
      code: 'invalid_value',
      location: {
        start: {offset: input.indexOf('0km')},
        end: {offset: input.indexOf('0km') + 3},
      },
    });
  });

  it('leaves tag existence and reference resolution to the server', () => {
    const input = 'tag[custom] location[radius(@ref, 1km)] open[@now]';
    expect(parseSearch(input).error).toBeNull();
  });

  it('returns the AST when an incomplete search is completed', () => {
    expect(parseSearch('name[coffee').error).not.toBeNull();
    expect(parseSearch('name[coffee]')).toMatchObject({
      query: {type: 'filter', key: 'name'},
      error: null,
    });
  });
});

it('adds an exact tag to every branch of an existing search', () => {
  const query = appendTagFilter('name[coffee] OR notes[espresso]', 'star.*');

  expect(parseSearch(query).query).toMatchObject({
    type: 'and',
    children: [
      {type: 'group', expression: {type: 'or'}},
      {
        type: 'filter',
        key: 'tag',
        arguments: [{operator: '=', value: {value: 'star.*', wildcards: []}}],
      },
    ],
  });
});

it('escapes tag names when starting a search', () => {
  const query = appendTagFilter(' ', 'a"b\\c]');

  expect(parseSearch(query).query).toMatchObject({
    type: 'filter',
    key: 'tag',
    arguments: [{operator: '=', value: {value: 'a"b\\c]'}}],
  });
});

describe('viewport filtering', () => {
  it.each([
    [
      {west: 170, east: 190, north: 10, south: -10},
      {west: 170, east: -170, north: 10, south: -10},
    ],
    [
      {west: -190, east: -170, north: 10, south: -10},
      {west: 170, east: -170, north: 10, south: -10},
    ],
    [
      {west: -200, east: 200, north: 100, south: -100},
      {west: -180, east: 180, north: 90, south: -90},
    ],
  ])('normalizes wrapped and full-world map bounds', (input, expected) => {
    expect(normalizeBounds(input)).toEqual(expected);
  });

  const places = [
    {id: 'east edge', coordinates: {longitude: -170, latitude: 10}},
    {id: 'midpoint', coordinates: {longitude: 0, latitude: 0}},
    {id: 'west edge', coordinates: {longitude: 170, latitude: -10}},
    {id: 'outside latitude', coordinates: {longitude: 175, latitude: 11}},
  ];

  it('includes wrapped bounds edges in the original result order', () => {
    const matches = placesInBounds(places, {west: 170, east: 190, north: 10, south: -10});
    expect(matches.map(place => place.id)).toEqual(['east edge', 'west edge']);
  });

  it('includes all longitudes for a world-spanning viewport', () => {
    const matches = placesInBounds(places, {west: 170, east: 530, north: 10, south: -10});
    expect(matches.map(place => place.id)).toEqual([
      'east edge',
      'midpoint',
      'west edge',
    ]);
  });
});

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

describe('user location ordering', () => {
  const referenceLocation = {longitude: -73.985, latitude: 40.726};

  it('uses the first user location as the reference and switches to distance', () => {
    expect(withUserLocation({sort: 'name'}, referenceLocation, 15)).toEqual({
      sort: 'distance',
      referenceLocation,
    });
  });

  it.each([
    {longitude: -73.98499, accuracy: 2},
    {longitude: -73.9845, accuracy: 100},
  ])(
    'keeps the reference when a reading is within the movement threshold',
    ({longitude, accuracy}) => {
      const current = {sort: 'distance', referenceLocation} as const;

      const next = withUserLocation(
        current,
        {longitude, latitude: referenceLocation.latitude},
        accuracy,
      );

      expect(next).toBe(current);
    },
  );

  it('updates the reference without overriding a later sort selection', () => {
    const location = {longitude: -73.98, latitude: 40.72};

    expect(
      withUserLocation({sort: 'recently-saved', referenceLocation}, location, 15),
    ).toEqual({
      sort: 'recently-saved',
      referenceLocation: location,
    });
  });
});

describe('result bounds', () => {
  const ring: Array<[number, number]> = [
    [0, 0],
    [2, 0],
    [2, 3],
    [0, 0],
  ];

  it('includes the filter boundary and pins outside it', () => {
    const bounds = resultBounds(
      [{coordinates: {longitude: -1, latitude: 1}}],
      {type: 'Polygon', coordinates: [ring]},
      0,
    );

    expect(bounds.toArray()).toEqual([
      [-1, 0],
      [2, 3],
    ]);
  });

  it('fits every polygon without pins in the nearest world copy', () => {
    const bounds = resultBounds(
      [],
      {
        type: 'MultiPolygon',
        coordinates: [
          [ring],
          [
            [
              [4, 1],
              [5, 1],
              [5, 2],
              [4, 1],
            ],
          ],
        ],
      },
      360,
    );

    expect(bounds.toArray()).toEqual([
      [360, 0],
      [365, 3],
    ]);
  });
});
