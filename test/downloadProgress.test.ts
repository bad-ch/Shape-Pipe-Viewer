// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {downloadProgress, DownloadTracker, sourceOf, watchFetch, watchImages} from '../examples/download-progress';

const PAGE = 'http://localhost:5173/examples/viewer.html';

describe('download progress of the examples', () => {
  it('names the data source', () => {
    expect(sourceOf('https://tile.openstreetmap.org/1/2/3.png', PAGE)).toBe('tile.openstreetmap.org');
    expect(sourceOf('/proxy/dem/1/2/3.tif', PAGE)).toBe('proxy/dem');
  });

  it('counts requests per round, without the cancelled ones', () => {
    let now = 0;
    const tracker = new DownloadTracker(() => now);
    const [a, b, c] = ['x', 'y', 'y'].map((s) => tracker.start(s));
    b.receive(10);
    expect(tracker.progress().pending).toEqual([{source: 'y', count: 2, bytes: 10}, {source: 'x', count: 1, bytes: 0}]);
    a.end('loaded');
    b.end('failed');
    c.end('cancelled');
    c.end('loaded');
    expect(tracker.progress()).toEqual({total: 2, done: 2, loaded: 1, failed: 1, bytes: 10, pending: []});
    // a request right away belongs to the same round, one after a pause starts over
    now = 500;
    tracker.start('x').end('loaded');
    expect(tracker.progress().total).toBe(3);
    now = 5000;
    tracker.start('x');
    expect(tracker.progress()).toMatchObject({total: 1, done: 0, loaded: 2});
  });

  it('follows a fetch until its body has arrived and leaves the response usable', async () => {
    const tracker = new DownloadTracker();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const scope = {fetch: (async () => new Response(new ReadableStream<Uint8Array>({start: (c) => void (body = c)}))) as typeof fetch};
    watchFetch(tracker, scope, PAGE);
    const response = await scope.fetch('https://example.org/data');
    body.enqueue(new Uint8Array(3));
    await vi.waitFor(() => expect(tracker.progress().bytes).toBe(3));
    expect(tracker.progress()).toMatchObject({total: 1, done: 0});
    body.close();
    await vi.waitFor(() => expect(tracker.progress()).toMatchObject({done: 1, loaded: 1}));
    expect((await response.arrayBuffer()).byteLength).toBe(3);
  });

  it('tells failed from cancelled fetches and ignores data in memory', async () => {
    const tracker = new DownloadTracker();
    const scope = {
      fetch: (async (url: string) => {
        if (url.includes('broken')) throw new TypeError('network');
        return new Response(null, {status: url.includes('missing') ? 404 : 500});
      }) as typeof fetch,
    };
    watchFetch(tracker, scope, PAGE);
    await scope.fetch('/a/broken').catch(() => {});
    await scope.fetch('/a/broken', {signal: AbortSignal.abort()}).catch(() => {});
    await scope.fetch('/a/missing');
    await scope.fetch('/a/error');
    await scope.fetch('data:,x');
    await vi.waitFor(() => expect(tracker.progress()).toMatchObject({total: 3, done: 3, loaded: 1, failed: 2}));
  });

  it('follows images', () => {
    const tracker = new DownloadTracker();
    watchImages(tracker, HTMLImageElement.prototype, PAGE);
    const image = new Image();
    image.src = 'https://example.org/1.png';
    image.src = 'https://example.org/2.png';
    expect(tracker.progress()).toMatchObject({total: 1, done: 0});
    image.dispatchEvent(new Event('load'));
    expect(tracker.progress()).toMatchObject({done: 1, loaded: 1});
    expect(image.src).toBe('https://example.org/2.png');
  });

  it('shows what is still downloading', () => {
    vi.useFakeTimers();
    const tracker = new DownloadTracker();
    const host = document.body.appendChild(document.createElement('div'));
    downloadProgress(host, tracker);
    const first = tracker.start('proxy/dem');
    tracker.start('tile.openstreetmap.org').receive(2500000);
    first.end('loaded');
    vi.advanceTimersByTime(100);
    expect(host.querySelector('progress')!.value).toBe(0.5);
    expect(host.textContent).toContain('1 of 2 requests done, 1 still downloading');
    expect(host.querySelector('li')!.textContent).toBe('tile.openstreetmap.org1 · 2.5 MB');
    vi.useRealTimers();
  });
});
