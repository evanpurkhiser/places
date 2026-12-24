import type {PinAnnotation, PinStyle} from '@places/common/contract/pin';

export type PinStyles = ReadonlyMap<string, PinStyle>;

export function pinStylesById(annotations: readonly PinAnnotation[]): PinStyles {
  const styles = new Map<string, PinStyle>();

  for (const {ids, style} of annotations) {
    for (const id of ids) {
      styles.set(id, style);
    }
  }

  return styles;
}
