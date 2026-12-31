import type {Coordinate} from './extent';
export type {Coordinate};

export function add(coordinate: Coordinate, delta: Coordinate): Coordinate {
  coordinate[0] += +delta[0];
  coordinate[1] += +delta[1];
  return coordinate;
}

export function distance(c1: Coordinate, c2: Coordinate): number {
  return Math.sqrt(squaredDistance(c1, c2));
}

export function squaredDistance(c1: Coordinate, c2: Coordinate): number {
  const dx = c1[0] - c2[0];
  const dy = c1[1] - c2[1];
  return dx * dx + dy * dy;
}

export function rotate(coordinate: Coordinate, angle: number): Coordinate {
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  const x = coordinate[0] * cosAngle - coordinate[1] * sinAngle;
  const y = coordinate[1] * cosAngle + coordinate[0] * sinAngle;
  coordinate[0] = x;
  coordinate[1] = y;
  return coordinate;
}

export function scale(coordinate: Coordinate, scaleValue: number): Coordinate {
  coordinate[0] *= scaleValue;
  coordinate[1] *= scaleValue;
  return coordinate;
}

export function equals(c1: Coordinate, c2: Coordinate): boolean {
  return c1[0] == c2[0] && c1[1] == c2[1];
}

export function toStringXY(coordinate: Coordinate, fractionDigits = 0): string {
  return format(coordinate, '{x}, {y}', fractionDigits);
}

export function format(coordinate: Coordinate | undefined, template: string, fractionDigits = 0): string {
  if (!coordinate) {
    return '';
  }
  return template.replace('{x}', coordinate[0].toFixed(fractionDigits)).replace('{y}', coordinate[1].toFixed(fractionDigits));
}

function degreesToStringHDMS(hemispheres: string, degrees: number, fractionDigits = 0): string {
  const normalizedDegrees = ((degrees + 180) % 360) - 180;
  const x = Math.abs(3600 * normalizedDegrees);
  const dflPrecision = fractionDigits;
  const precision = Math.pow(10, dflPrecision);
  let deg = Math.floor(x / 3600);
  let min = Math.floor((x - deg * 3600) / 60);
  let sec = +(x - deg * 3600 - min * 60).toFixed(dflPrecision);
  if (sec >= 60) {
    sec = 0;
    min += 1;
  }
  if (min >= 60) {
    min = 0;
    deg += 1;
  }
  return deg + '\u00b0 ' + String(min).padStart(2, '0') + '\u2032 ' + String(sec.toFixed(dflPrecision)).padStart(2 + (dflPrecision ? dflPrecision + 1 : 0), '0') + '\u2033' + (normalizedDegrees == 0 ? '' : ' ' + hemispheres.charAt(normalizedDegrees < 0 ? 1 : 0)) + (precision ? '' : '');
}

export function toStringHDMS(coordinate: Coordinate | undefined, fractionDigits?: number): string {
  if (!coordinate) {
    return '';
  }
  return degreesToStringHDMS('NS', coordinate[1], fractionDigits) + ' ' + degreesToStringHDMS('EW', coordinate[0], fractionDigits);
}
