import type {MapStyleDataEvent} from 'maplibre-gl';

interface Palette {
  background: string;
  park: string;
  landuse: string;
  residential: string;
  water: string;
  waterway: string;
  waterShadow?: string;
  roads: Map<string, string>;
}

export const styleButter = basemapStyle({
  background: '#edeff0',
  park: '#b6d5bc',
  landuse: '#ccded0',
  residential: 'rgba(0, 0, 0, 0.025)',
  water: '#99c5dc',
  waterway: '#99c5dc',
  waterShadow: '#99c5dc',
  roads: new Map([
    ['service_fill', '#ffffff'],
    ['minor_fill', '#ffffff'],
    ['sec_fill', '#ffffff'],
    ['sec_case', '#c5cdd0'],
    ['pri_fill', '#fffcec'],
    ['pri_case', '#bfc8c9'],
    ['trunk_fill', '#ffe59b'],
    ['trunk_case', '#d9b76b'],
    ['mot_fill', '#ffe59b'],
    ['mot_case', '#d9b76b'],
  ]),
});

export const styleGraphite = basemapStyle({
  background: '#1a1a1c',
  park: '#3e5941',
  landuse: '#39493a',
  residential: 'rgba(0, 0, 0, 0.12)',
  water: '#264858',
  waterway: '#4785a0',
  roads: new Map([
    ['service_fill', '#404045'],
    ['minor_fill', '#404045'],
    ['sec_fill', '#404045'],
    ['pri_fill', '#717175'],
    ['trunk_fill', '#717175'],
    ['mot_fill', '#717175'],
  ]),
});

function basemapStyle(palette: Palette) {
  const fills = new Map([
    ['landcover', palette.park],
    ['park_national_park', palette.park],
    ['park_nature_reserve', palette.park],
    ['landuse', palette.landuse],
    ['landuse_residential', palette.residential],
    ['water', palette.water],
    ['water_shadow', palette.waterShadow],
  ]);

  return ({target: map}: MapStyleDataEvent) => {
    // Paint changes also trigger styledata.
    if (
      !map.getLayer('background') ||
      map.getPaintProperty('background', 'background-color') === palette.background
    ) {
      return;
    }

    map.setPaintProperty('background', 'background-color', palette.background);

    for (const id of map.getLayersOrder()) {
      const fill = fills.get(id);

      if (fill) {
        map.setPaintProperty(id, 'fill-color', fill);
        continue;
      }

      // CARTO splits each road class by structure and ramp status.
      const road = /^(?:road|bridge|tunnel)_([a-z]+_(?:fill|case))/.exec(id)?.[1];
      const line = id === 'waterway' ? palette.waterway : road && palette.roads.get(road);

      if (line) {
        map.setPaintProperty(id, 'line-color', line);
      }
    }
  };
}
