// A minimal writer of IFC4 STEP files for the sample models (make-sample-ifc.mjs, make-campus-ifc.mjs).
import {mkdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const ref = (id) => ({ref: id});
export const enumeration = (name) => ({enumeration: name});
export const typed = (type, value) => ({type, value});
export const int = (value) => ({int: value});
export const DERIVED = {derived: true};

const real = (v) => {
  const s = String(Math.round(v * 1e6) / 1e6);
  return s.includes('.') || s.includes('e') ? s : `${s}.`;
};

/** ISO 10303-21 string: quotes and backslashes doubled, everything beyond ASCII as `\X2\hhhh\X0\`. */
const text = (s) =>
  `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;

function encode(v) {
  if (v === null || v === undefined) return '$';
  if (Array.isArray(v)) return `(${v.map(encode).join(',')})`;
  if (typeof v === 'number') return real(v);
  if (typeof v === 'string') return text(v);
  if (typeof v === 'boolean') return v ? '.T.' : '.F.';
  if (v.derived) return '*';
  if (v.ref !== undefined) return `#${v.ref}`;
  if (v.enumeration !== undefined) return `.${v.enumeration}.`;
  if (v.int !== undefined) return String(v.int);
  return `${v.type}(${encode(v.value)})`;
}

/** Degrees to `IfcCompoundPlaneAngleMeasure` (degrees, minutes, seconds, millionths of a second). */
export function compoundAngle(degrees) {
  let rest = Math.round(Math.abs(degrees) * 3600 * 1e6);
  const millionths = rest % 1e6;
  rest = Math.floor(rest / 1e6);
  const sign = Math.sign(degrees) || 1;
  return [Math.floor(rest / 3600), Math.floor(rest / 60) % 60, rest % 60, millionths].map((v) => int(sign * v));
}

export const UP = [0, 0, 1];

export function createIfc() {
  const lines = [];

  function add(type, ...args) {
    const id = lines.length + 1;
    lines.push(`#${id}=${type}(${args.map(encode).join(',')});`);
    return ref(id);
  }

  /** Deterministic 22 character GlobalId, so that regenerating a file does not change it. */
  let guidCount = 0;
  function guid() {
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
    let n = ++guidCount;
    let s = '';
    for (let i = 0; i < 20; i++) {
      s = alphabet[n % 64] + s;
      n = Math.floor(n / 64);
    }
    return `0s${s}`;
  }

  /** An `IfcRoot` subtype: GlobalId, OwnerHistory, Name, Description, then `args`. */
  const root = (type, name, description, ...args) => add(type, guid(), null, name, description, ...args);

  // points and directions are shared
  const cache = new Map();
  const cached = (type, coordinates) => {
    const key = type + coordinates.map(real).join();
    let result = cache.get(key);
    if (!result) cache.set(key, (result = add(type, coordinates)));
    return result;
  };
  const point = (...c) => cached('IFCCARTESIANPOINT', c);
  const direction = (...c) => cached('IFCDIRECTION', c);
  const axis = (location = [0, 0, 0], z = null, x = null) => add('IFCAXIS2PLACEMENT3D', point(...location), z && direction(...z), x && direction(...x));
  const placement = (relativeTo, location = [0, 0, 0], angle = 0) =>
    add('IFCLOCALPLACEMENT', relativeTo, angle ? axis(location, UP, [Math.cos(angle), Math.sin(angle), 0]) : axis(location));

  const styles = new Map();
  /** An `IfcSurfaceStyle`, one per name. */
  function style(name, [r, g, b], transparency = 0) {
    if (!styles.has(name)) {
      const colour = add('IFCCOLOURRGB', null, r, g, b);
      const rendering = add('IFCSURFACESTYLERENDERING', colour, transparency, null, null, null, null, null, null, enumeration('NOTDEFINED'));
      styles.set(name, add('IFCSURFACESTYLE', name, enumeration('BOTH'), [rendering]));
    }
    return styles.get(name);
  }

  function styled(item, surface) {
    if (surface) add('IFCSTYLEDITEM', item, [surface], null);
    return item;
  }

  const origin2d = (x = 0, y = 0) => add('IFCAXIS2PLACEMENT2D', point(x, y), null);

  const extrude = (profile, position, depth, surface) => styled(add('IFCEXTRUDEDAREASOLID', profile, position, direction(...UP), depth), surface);

  /** Box with the corners `min` and `max` in the coordinates of the element. */
  function box(min, max, surface) {
    const [dx, dy, dz] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const profile = add('IFCRECTANGLEPROFILEDEF', enumeration('AREA'), null, origin2d(dx / 2, dy / 2), dx, dy);
    return extrude(profile, axis(min), dz, surface);
  }

  /** Polygon `[[y, z], …]` in the vertical y/z plane, extruded from `x0` to `x1`. */
  function prism(outline, x0, x1, surface) {
    const points = [...outline, outline[0]].map((p) => point(...p));
    const profile = add('IFCARBITRARYCLOSEDPROFILEDEF', enumeration('AREA'), null, add('IFCPOLYLINE', points));
    return extrude(profile, axis([x0, 0, 0], [1, 0, 0], [0, 1, 0]), x1 - x0, surface);
  }

  /** Vertical cylinder standing at `[x, y, z]`. */
  function cylinder(base, radius, height, surface) {
    const profile = add('IFCCIRCLEPROFILEDEF', enumeration('AREA'), null, origin2d(), radius);
    return extrude(profile, axis(base), height, surface);
  }

  /** Placement whose Z axis runs from `from` to `to`, and the length; X stays horizontal. */
  function along(from, to) {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(...d);
    const z = d.map((v) => v / length);
    const h = Math.hypot(z[0], z[1]);
    const x = h < 1e-9 ? [1, 0, 0] : [-z[1] / h, z[0] / h, 0];
    return {position: axis(from, z, x), length};
  }

  /** Round bar or pipe (with `thickness`: hollow) from `from` to `to`. */
  function tube(from, to, radius, surface, thickness = 0) {
    const profile = thickness
      ? add('IFCCIRCLEHOLLOWPROFILEDEF', enumeration('AREA'), null, origin2d(), radius, thickness)
      : add('IFCCIRCLEPROFILEDEF', enumeration('AREA'), null, origin2d(), radius);
    const {position, length} = along(from, to);
    return extrude(profile, position, length, surface);
  }

  /** Rectangular bar of `width` (horizontal) × `height` from `from` to `to`. */
  function bar(from, to, width, height, surface) {
    const profile = add('IFCRECTANGLEPROFILEDEF', enumeration('AREA'), null, origin2d(), width, height);
    const {position, length} = along(from, to);
    return extrude(profile, position, length, surface);
  }

  /** Steel I section from `from` to `to`. */
  function ibeam(from, to, width, depth, surface) {
    const profile = add('IFCISHAPEPROFILEDEF', enumeration('AREA'), null, origin2d(), width, depth, width * 0.07, width * 0.1, null, null, null);
    const {position, length} = along(from, to);
    return extrude(profile, position, length, surface);
  }

  /** A faceted ball (icosahedron), stretched by `sz` in height. */
  function ball([x, y, z], radius, surface, sz = 1) {
    const t = (1 + Math.sqrt(5)) / 2;
    const k = radius / Math.hypot(1, t);
    const vertices = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    const faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const points = add('IFCCARTESIANPOINTLIST3D', vertices.map(([a, b, c]) => [x + a * k, y + b * k, z + c * k * sz]));
    return styled(add('IFCTRIANGULATEDFACESET', points, null, true, faces.map((f) => f.map((i) => int(i + 1))), null), surface);
  }

  /** Writes the data section to `url` (a `URL` of this package) with an IFC4 header. */
  function save(url, {name, application}) {
    const file = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME(${text(name)},'2026-12-29T00:00:00',(''),(''),${text(application)},'Shape-Pipe-Viewer','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
    const out = fileURLToPath(url);
    mkdirSync(fileURLToPath(new URL('./', url)), {recursive: true});
    writeFileSync(out, file);
    console.log(`${out}: ${lines.length} entities, ${(file.length / 1024).toFixed(0)} KiB`);
  }

  return {add, root, point, direction, axis, placement, style, styled, origin2d, extrude, box, prism, cylinder, tube, bar, ibeam, ball, save};
}
