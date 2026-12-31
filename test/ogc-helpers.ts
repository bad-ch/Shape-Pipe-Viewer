import {vi} from 'vitest';

/** Recording stand-in for `CanvasRenderingContext2D`: every method call is appended to `calls`. */
export function fakeContext(width = 256, height = 256, canvas?: any) {
  const calls: any[][] = [];
  const props: Record<string, any> = {globalAlpha: 1, canvas: canvas ?? {width, height}};
  const ctx = new Proxy(
    {},
    {
      get(_t, p: string) {
        if (p in props) return props[p];
        return (...args: any[]) => {
          calls.push([p, ...args]);
        };
      },
      set(_t, p: string, v) {
        props[p] = v;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return {ctx, calls, props};
}

/** Installs a `fetch` mock; `handler` returns a body (object -> JSON, Uint8Array/string as is) or a `Response`. */
export function mockFetch(handler: (url: string) => any) {
  const urls: string[] = [];
  const fn = vi.fn(async (input: any) => {
    const url = String(input);
    urls.push(url);
    const r = handler(url);
    if (r instanceof Response) return r;
    if (r === undefined) return new Response('not found', {status: 404});
    if (typeof r === 'string' || r instanceof Uint8Array) return new Response(r as any, {status: 200});
    return new Response(JSON.stringify(r), {status: 200, headers: {'content-type': 'application/json'}});
  });
  vi.stubGlobal('fetch', fn);
  return {urls, fn};
}
