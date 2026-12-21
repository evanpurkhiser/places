import {
  createParser,
  createSerializer,
  parseAsBoolean,
  parseAsString,
  type UrlKeys,
} from 'nuqs/server';
import {z} from 'zod';

const latitude = z.number().min(-90).max(90).describe('Latitude in degrees.');
const longitude = z.number().min(-180).max(180).describe('Longitude in degrees.');
const zoom = z.number().min(0).max(22).describe('Map zoom level.');

const camera = z.tuple([latitude, longitude, zoom]);

const boundingBox = z
  .tuple([longitude, latitude, longitude, latitude])
  .refine(
    ([west, south, east, north]) => west < east && south < north,
    'Expected west < east and south < north.',
  );

export const mapView = z
  .discriminatedUnion('type', [
    z.object({type: z.literal('results').describe('Fit matches once.')}),
    z.object({
      type: z.literal('center').describe('Center at a point.'),
      latitude,
      longitude,
      zoom,
    }),
    z.object({
      type: z.literal('bounds').describe('Fit a rectangle.'),
      bbox: boundingBox.describe('West, south, east, north in degrees.'),
    }),
  ])
  .describe('Initial map view. Defaults to fitting all matches once.');

function coordinates(value: string) {
  return value.split(',').map(part => (part.trim() ? Number(part) : null));
}

const parseBounds = createParser({
  parse(value) {
    return boundingBox.safeParse(coordinates(value)).data ?? null;
  },
  serialize: bounds => bounds.join(','),
});

const parseMapView = createParser({
  parse(value) {
    const result = camera.safeParse(coordinates(value));

    if (!result.success) {
      return null;
    }

    const [latitude, longitude, zoom] = result.data;
    return {latitude, longitude, zoom};
  },
  serialize({latitude, longitude, zoom}) {
    return [latitude.toFixed(6), longitude.toFixed(6), zoom.toFixed(2)].join(',');
  },
}).withOptions({history: 'replace'});

export const mapUrlKeys = {
  query: 'q',
  camera: 'map',
  fitResults: 'zoom',
  bounds: 'bbox',
  selectedId: 'place',
} satisfies Required<UrlKeys<typeof mapUrlParams>>;

export const mapUrlParams = {
  query: parseAsString.withDefault('').withOptions({history: 'push'}),
  camera: parseMapView,
  fitResults: parseAsBoolean,
  bounds: parseBounds,
  selectedId: parseAsString,
};

const serialize = createSerializer(mapUrlParams, {urlKeys: mapUrlKeys});

export function getMapLink(
  base: string,
  {query, view = {type: 'results'}}: {query?: string; view?: z.infer<typeof mapView>},
) {
  switch (view.type) {
    case 'results':
      return serialize(base, {query, fitResults: true});
    case 'center':
      return serialize(base, {query, camera: view});
    case 'bounds':
      return serialize(base, {query, bounds: view.bbox});
  }
}
