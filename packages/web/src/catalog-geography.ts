// PostGIS sends two-dimensional WGS 84 geography points as EWKB.
export function decodeCatalogCoordinates(value: string) {
  if (!/^(0101000020e6100000|0020000001000010e6)[\da-f]{32}$/i.test(value)) {
    return null;
  }

  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(value.slice(18 + i * 2, 20 + i * 2), 16);
  }

  const view = new DataView(bytes.buffer);
  const littleEndian = value.startsWith('01');
  const longitude = view.getFloat64(0, littleEndian);
  const latitude = view.getFloat64(8, littleEndian);
  return Number.isFinite(longitude) && Number.isFinite(latitude)
    ? {longitude, latitude}
    : null;
}
