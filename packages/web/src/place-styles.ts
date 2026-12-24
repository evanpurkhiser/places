import type {PlaceAnnotation, PlaceStyle} from '@places/common/contract/place-style';

export type PlaceStyles = ReadonlyMap<string, PlaceStyle>;

export function stylesByPlaceId(annotations: readonly PlaceAnnotation[]): PlaceStyles {
  const styles = new Map<string, PlaceStyle>();

  for (const {ids, style} of annotations) {
    for (const id of ids) {
      styles.set(id, style);
    }
  }

  return styles;
}
