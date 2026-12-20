import {createParser} from 'nuqs';
import {z} from 'zod';

const camera = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
  z.number().min(0).max(22),
]);

interface MapView {
  latitude: number;
  longitude: number;
  zoom: number;
}

export const parseMapView = createParser<MapView>({
  parse(value) {
    const result = camera.safeParse(
      value.split(',').map(part => (part.trim() ? Number(part) : null)),
    );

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
