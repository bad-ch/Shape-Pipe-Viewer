import {modulo} from './math';

export function appendParams(uri: string, params: Record<string, any>): string {
  const keyParams: string[] = [];
  Object.keys(params).forEach((k) => {
    if (params[k] !== null && params[k] !== undefined) {
      // commas stay literal: OGC API servers (e.g. ldproxy) reject %2C in bbox lists
      keyParams.push(k + '=' + encodeURIComponent(params[k]).replace(/%2C/gi, ','));
    }
  });
  const qs = keyParams.join('&');
  uri = uri.replace(/[?&]$/, '');
  uri += uri.includes('?') ? '&' : '?';
  return uri + qs;
}

export function renderXYZTemplate(template: string, z: number, x: number, y: number, maxY?: number): string {
  return template
    .replace(/\{z\}/g, z.toString())
    .replace(/\{x\}/g, x.toString())
    .replace(/\{y\}/g, y.toString())
    .replace(/\{-y\}/g, () => {
      if (maxY === undefined) {
        throw new Error('If the URL template has a {-y} placeholder, the grid extent must be known');
      }
      return (maxY - y).toString();
    });
}

export function hashZXY(z: number, x: number, y: number): number {
  return (x << z) + y;
}

export function pickUrl(urls: string[], z: number, x: number, y: number): string {
  return urls[modulo(hashZXY(z, x, y), urls.length)];
}

/** Expands `{a-c}` / `{1-4}` ranges into a list of URLs. */
export function expandUrl(url: string): string[] {
  const urls: string[] = [];
  let match = /\{([a-z])-([a-z])\}/.exec(url);
  if (match) {
    const stop = match[2].charCodeAt(0);
    for (let c = match[1].charCodeAt(0); c <= stop; ++c) {
      urls.push(url.replace(match[0], String.fromCharCode(c)));
    }
    return urls;
  }
  match = /\{(\d+)-(\d+)\}/.exec(url);
  if (match) {
    const stop = parseInt(match[2], 10);
    for (let i = parseInt(match[1], 10); i <= stop; i++) {
      urls.push(url.replace(match[0], i.toString()));
    }
    return urls;
  }
  urls.push(url);
  return urls;
}

/** `compareVersions('1.3.0', '1.3')` etc. */
export function compareVersions(v1: string | number, v2: string | number): number {
  const s1 = String(v1).split('.');
  const s2 = String(v2).split('.');
  for (let i = 0; i < Math.max(s1.length, s2.length); i++) {
    const d = parseInt(s1[i] || '0', 10) - parseInt(s2[i] || '0', 10);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}
