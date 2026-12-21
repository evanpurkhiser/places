import {createParser} from 'nuqs';
import {z} from 'zod';

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const zoom = z.number().min(0).max(22);

const camera = z.tuple([latitude, longitude, zoom]);

const boundingBox = z
  .tuple([longitude, latitude, longitude, latitude])
  .refine(
    ([west, south, east, north]) => west < east && south < north,
    'Expected west < east and south < north.',
  );

function coordinates(value: string) {
  return value.split(',').map(part => (part.trim() ? Number(part) : null));
}

export const parseBounds = createParser({
  parse(value) {
    return boundingBox.safeParse(coordinates(value)).data ?? null;
  },
  serialize: bounds => bounds.join(','),
});

interface MapView {
  latitude: number;
  longitude: number;
  zoom: number;
}

export const parseMapView = createParser<MapView>({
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
