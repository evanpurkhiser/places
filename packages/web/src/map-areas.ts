import type {AreaOverlay} from '@places/common/contract/area';

import {mapColor} from './map-color.ts';
import {hatchPrefix} from './map-symbols.ts';

export function areaFeatures(overlay?: AreaOverlay | null) {
  const parts = overlay?.parts.length
    ? overlay.parts
    : overlay
      ? [{...overlay, surface: overlay.geometry, edges: overlay.geometry}]
      : [];

  const features = parts.flatMap(({color, excluded, surface, edges}) => {
    const tint = mapColor(color ?? (excluded ? 'red' : 'teal'));
    const opacity = color ? 0.13 : 0.06;
    const result = [];

    if (surface) {
      result.push({
        type: 'Feature' as const,
        geometry: surface,
        properties: {
          fill: tint,
          opacity: excluded ? 0.03 : opacity,
          hatch: excluded ? hatchPrefix + tint : null,
        },
      });
    }

    if (edges) {
      result.push({
        type: 'Feature' as const,
        geometry: edges,
        properties: {outline: tint, excluded},
      });
    }

    return result;
  });

  return {type: 'FeatureCollection' as const, features};
}
