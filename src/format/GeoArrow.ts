// The native geometry encodings of GeoArrow as GeoParquet stores them (1.1: separated coordinates), decoded from the
// values of a reader like hyparquet: a position is a struct `{x, y, z?, m?}`, everything above it are nested lists.

/** `encoding` of a GeoParquet geometry column → GeoJSON type and the number of lists around the positions. */
const ENCODINGS = {
  point: ['Point', 0],
  linestring: ['LineString', 1],
  polygon: ['Polygon', 2],
  multipoint: ['MultiPoint', 1],
  multilinestring: ['MultiLineString', 2],
  multipolygon: ['MultiPolygon', 3],
} as const;

export type GeoArrowEncoding = keyof typeof ENCODINGS;

export function isGeoArrowEncoding(encoding: string): encoding is GeoArrowEncoding {
  return Object.hasOwn(ENCODINGS, encoding);
}

/** A GeoArrow value as GeoJSON geometry object. */
export function geoArrowToGeoJSON(value: any, encoding: GeoArrowEncoding): {type: string; coordinates: any} {
  const [type, depth] = ENCODINGS[encoding];
  return {type, coordinates: toCoordinates(value, depth)};
}

function toCoordinates(value: any, depth: number): any {
  if (depth) return value.map((part: any) => toCoordinates(part, depth - 1));
  // z before m, as in WKB
  const position = [value.x, value.y];
  if (value.z !== undefined) position.push(value.z);
  if (value.m !== undefined) position.push(value.m);
  return position;
}
