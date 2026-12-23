export function parsePostgisPoint(value) {
  if (typeof value !== 'string') return null;

  const wkt = value.match(/POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/i);
  if (wkt) {
    const lng = Number(wkt[1]);
    const lat = Number(wkt[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { latitude: lat, longitude: lng };
    }
  }

  // PostGIS may serialize geography as EWKB hex (25 bytes for a POINT).
  if (/^(?:[0-9a-f]{2}){25}$/i.test(value)) {
    try {
      const bytes = Uint8Array.from(value.match(/.{2}/g), (pair) => parseInt(pair, 16));
      const view = new DataView(bytes.buffer);
      const littleEndian = bytes[0] === 1;
      const longitude = view.getFloat64(9, littleEndian);
      const latitude = view.getFloat64(17, littleEndian);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)
        && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
        return { latitude, longitude };
      }
    } catch (_) {
      return null;
    }
  }

  return null;
}
