import {renderQueryString} from 'nuqs/adapters/custom';
import {createLoader} from 'nuqs/server';
import {expect, it} from 'vitest';

import {getMapLink, mapUrlKeys, mapUrlParams, mapView} from './map-url.ts';

const {camera: parseMapView, bounds: parseBounds} = mapUrlParams;
const base = 'https://places.example.com/';
const load = createLoader(mapUrlParams, {urlKeys: mapUrlKeys});

it('reads shared map links using their public parameter names', () => {
  expect(load('?q=coffee&map=25,121,14&place=abc')).toMatchObject({
    query: 'coffee',
    camera: {latitude: 25, longitude: 121, zoom: 14},
    selectedId: 'abc',
  });
  expect(load('?bbox=120,24,122,26').bounds).toEqual([120, 24, 122, 26]);
  expect(load('?zoom=true').fitResults).toBe(true);
});

it('preserves a query and requests a one-time fit by default', () => {
  const query = 'name["A & B"]';
  expect(load(getMapLink(base, {query}))).toMatchObject({query, fitResults: true});
});

it('round trips a map center and fractional zoom', () => {
  const view = {latitude: 40.726, longitude: -74.002, zoom: 13.25};
  expect(parseMapView.parse(parseMapView.serialize(view))).toEqual(view);
});

it.each(['', '1,2', '1,,3', 'a,2,3', '91,0,5', '0,-181,5', '0,0,23'])(
  'ignores invalid map views (%s)',
  value => expect(parseMapView.parse(value)).toBeNull(),
);

it('reads bounds in west, south, east, north order', () => {
  expect(parseBounds.parse('120,24,122,26')).toEqual([120, 24, 122, 26]);
});

it.each(['1,2,3', '0,0,181,1', '2,0,1,1', '0,1,2,1'])(
  'rejects invalid bounds %s',
  value => expect(parseBounds.parse(value)).toBeNull(),
);

it('opens a generated link at the requested center and zoom', () => {
  const center = {latitude: 25.034, longitude: 121.533, zoom: 14.5};
  const url = getMapLink(base, {view: {type: 'center', ...center}});
  expect(load(url).camera).toEqual(center);
});

it('opens a generated link at the requested bounds', () => {
  const url = getMapLink(base, {view: {type: 'bounds', bbox: [120, 24, 122, 26]}});
  expect(load(url).bounds).toEqual([120, 24, 122, 26]);
});

it('rejects a generated view with inverted bounds', () => {
  expect(mapView.safeParse({type: 'bounds', bbox: [122, 24, 120, 26]}).success).toBe(
    false,
  );
});

it('uses URLSearchParams encoding for browser and generated map links', () => {
  const query = '(name["Aoyama Premier"] OR name[下北ホール]){color:#804000}';
  const params = new URLSearchParams({q: query, zoom: 'true'});
  const link = getMapLink(base, {query});

  expect(renderQueryString(params)).toBe(`?${params.toString()}`);
  expect(link).toBe(`${base}?${params.toString()}`);
  expect(load(link).query).toBe(query);
});
