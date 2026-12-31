// Progress of the data an example downloads: what has arrived and what is still on its way, per data source.
// All downloads of the examples (tiles, DTMs, features, 3D tiles) go through `fetch` or an `<img>` element, so both are
// observed here; the library needs no changes.

export type Outcome = 'loaded' | 'failed' | 'cancelled';

export type Download = {
  /** Bytes that have arrived since the last call. */
  receive(bytes: number): void;
  end(outcome: Outcome): void;
};

export type Progress = {
  /** Requests since the data was last complete (cancelled ones are left out). */
  total: number;
  done: number;
  /** Since the page was opened. */
  loaded: number;
  failed: number;
  bytes: number;
  /** Data sources with requests in flight, the busiest first; `bytes` of those requests so far. */
  pending: Array<{source: string; count: number; bytes: number}>;
};

/** A request after a pause this long (ms) starts a new round of the progress bar. */
const PAUSE = 1000;

/** Host of another server, else the first two parts of the path (`proxy/dem`, `examples/data`, ...). */
export function sourceOf(url: string, page: string): string {
  const {origin, hostname, pathname} = new URL(url, page);
  if (origin !== new URL(page).origin) return hostname;
  return pathname.split('/').filter(Boolean).slice(0, 2).join('/') || hostname;
}

export class DownloadTracker {
  private active_ = new Set<{source: string; bytes: number}>();
  private listeners_: Array<() => void> = [];
  private total_ = 0;
  private done_ = 0;
  private loaded_ = 0;
  private failed_ = 0;
  private bytes_ = 0;
  private idleSince_ = -Infinity;
  private now_: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now_ = now;
  }

  onChange(listener: () => void): void {
    this.listeners_.push(listener);
  }

  start(source: string): Download {
    if (!this.active_.size && this.now_() - this.idleSince_ > PAUSE) this.total_ = this.done_ = 0;
    const request = {source, bytes: 0};
    this.active_.add(request);
    this.total_++;
    this.changed_();
    return {
      receive: (bytes) => {
        if (!this.active_.has(request)) return;
        request.bytes += bytes;
        this.bytes_ += bytes;
        this.changed_();
      },
      end: (outcome) => {
        if (!this.active_.delete(request)) return;
        if (outcome === 'cancelled') this.total_--;
        else this.done_++;
        if (outcome === 'loaded') this.loaded_++;
        if (outcome === 'failed') this.failed_++;
        if (!this.active_.size) this.idleSince_ = this.now_();
        this.changed_();
      },
    };
  }

  progress(): Progress {
    const sources = new Map<string, {source: string; count: number; bytes: number}>();
    for (const {source, bytes} of this.active_) {
      const s = sources.get(source) ?? {source, count: 0, bytes: 0};
      s.count++;
      s.bytes += bytes;
      sources.set(source, s);
    }
    return {
      total: this.total_,
      done: this.done_,
      loaded: this.loaded_,
      failed: this.failed_,
      bytes: this.bytes_,
      pending: [...sources.values()].sort((a, b) => b.count - a.count || a.source.localeCompare(b.source)),
    };
  }

  private changed_(): void {
    for (const listener of this.listeners_) listener();
  }
}

/** `data:` and `blob:` URLs are in memory already (e.g. the textures of a glTF). */
const isDownload = (url: string) => !!url && !/^(data|blob):/i.test(url);

async function count(response: Response, download: Download): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return;
    download.receive(value.byteLength);
  }
}

/** Reports every `fetch` of `scope` to the tracker. The caller gets the untouched response; a clone of it is counted. */
export function watchFetch(tracker: DownloadTracker, scope: {fetch: typeof fetch}, page: string): void {
  const original = scope.fetch;
  scope.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : null;
    const url = request ? request.url : String(input);
    if (!isDownload(url)) return original.call(scope, input, init);
    const download = tracker.start(sourceOf(url, page));
    const signal = init?.signal ?? request?.signal;
    const broken = () => download.end(signal?.aborted ? 'cancelled' : 'failed');
    let response: Response;
    try {
      response = await original.call(scope, input, init);
    } catch (error) {
      broken();
      throw error;
    }
    // 404: a tile pyramid has no data there, which is not an error
    const failed = !response.ok && response.status !== 404 && response.type !== 'opaque';
    void count(response.clone(), download).then(() => download.end(failed ? 'failed' : 'loaded'), broken);
    return response;
  };
}

/** Reports images loaded by setting `src` (their size is not known to the page). */
export function watchImages(tracker: DownloadTracker, prototype: HTMLImageElement, page: string): void {
  const src = Object.getOwnPropertyDescriptor(prototype, 'src')!;
  const running = new WeakMap<HTMLImageElement, (outcome: Outcome) => void>();
  Object.defineProperty(prototype, 'src', {
    ...src,
    set(this: HTMLImageElement, value: string) {
      // a new `src` abandons the previous one
      running.get(this)?.('cancelled');
      const url = String(value);
      if (isDownload(url)) {
        const download = tracker.start(sourceOf(url, page));
        const onLoad = () => end('loaded');
        const onError = () => end('failed');
        const end = (outcome: Outcome) => {
          this.removeEventListener('load', onLoad);
          this.removeEventListener('error', onError);
          running.delete(this);
          download.end(outcome);
        };
        this.addEventListener('load', onLoad);
        this.addEventListener('error', onError);
        running.set(this, end);
      }
      src.set!.call(this, value);
    },
  });
}

/** Watches all downloads of the page. Call before the first one starts. */
export function trackDownloads(): DownloadTracker {
  const tracker = new DownloadTracker();
  watchFetch(tracker, window, location.href);
  watchImages(tracker, HTMLImageElement.prototype, location.href);
  return tracker;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.round(bytes / 1e3)} kB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

const CSS = `
.dl{margin:8px 0;font-size:12px;font-variant-numeric:tabular-nums}
.dl progress{display:block;width:100%;height:8px;accent-color:#2d7ff9}
/* fixed heights (two lines of totals, three data sources): the controls below do not jump while loading */
.dl-summary{margin-top:3px;line-height:1.4;height:2.8em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.dl-failed{color:#b42323}
.dl ul{list-style:none;margin:3px 0 0;padding:0;color:#666;line-height:1.4;height:4.2em;overflow:auto}
.dl li{display:flex;gap:8px;justify-content:space-between}
.dl li span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dl li span:last-child{white-space:nowrap}
`;

/** A progress bar with the totals and the sources that are still downloading. */
export function downloadProgress(host: HTMLElement, tracker: DownloadTracker): void {
  host.className = 'dl';
  host.innerHTML = '<progress max="1" value="0" aria-label="Data download"></progress><div class="dl-summary">No data requested yet.</div><ul></ul>';
  const style = document.createElement('style');
  style.textContent = CSS;
  host.before(style);
  const bar = host.querySelector('progress')!;
  const summary = host.querySelector('.dl-summary')!;
  const list = host.querySelector('ul')!;

  const span = (text: string, className = '') => {
    const el = document.createElement('span');
    el.textContent = text;
    el.className = className;
    return el;
  };
  const render = () => {
    const {total, done, loaded, failed, bytes, pending} = tracker.progress();
    const waiting = total - done;
    bar.value = total ? done / total : 1;
    summary.replaceChildren(
      span(waiting ? `${done} of ${total} requests done, ${waiting} still downloading` : 'All data loaded'),
      document.createElement('br'),
      span(`${loaded} loaded · ${formatBytes(bytes)} received`),
    );
    if (failed) summary.append(span(` · ${failed} failed`, 'dl-failed'));
    list.replaceChildren(
      ...pending.map(({source, count: requests, bytes: received}) => {
        const item = document.createElement('li');
        item.append(span(source), span(received ? `${requests} · ${formatBytes(received)}` : String(requests)));
        return item;
      }),
    );
  };

  // hundreds of tiles change the numbers many times per frame
  let scheduled = false;
  tracker.onChange(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      render();
    }, 100);
  });
}
