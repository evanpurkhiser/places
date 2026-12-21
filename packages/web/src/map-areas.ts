import type {AreaOverlay} from '@places/common/contract/area';

import {hatchPrefix, mapColor} from './map-symbols.ts';

export function areaFeatures(overlay?: AreaOverlay | null) {
  const parts = overlay?.parts.length
    ? overlay.parts
    : overlay
      ? [{...overlay, surface: overlay.geometry, edges: overlay.geometry}]
      : [];

  const features = parts.flatMap(({style, excluded, surface, edges}) => {
    const outline = mapColor(style.outline ?? (excluded ? 'red' : 'teal'));
    const fill = style.fill ? mapColor(style.fill) : outline;
    const opacity = style.fill || style.outline ? 0.13 : 0.06;
    const result = [];

    if (surface) {
      result.push({
        type: 'Feature' as const,
        geometry: surface,
        properties: {
          fill,
          opacity: excluded ? 0.03 : opacity,
          ...(excluded && {hatch: hatchPrefix + fill}),
        },
      });
    }

    if (edges) {
      result.push({
        type: 'Feature' as const,
        geometry: edges,
        properties: {outline, excluded},
      });
    }

    return result;
  });

  return {type: 'FeatureCollection' as const, features};
}
