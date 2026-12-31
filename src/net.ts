export class ResponseError extends Error {
  response: Response;
  constructor(response: Response) {
    super('Unexpected response status: ' + response.status);
    this.name = 'ResponseError';
    this.response = response;
  }
}

export type RequestOptions = {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  credentials?: RequestCredentials;
  referrerPolicy?: ReferrerPolicy;
  /** Aborts the request when no response headers arrived after this many ms. */
  timeout?: number;
};

export async function fetchOk(url: string, options: RequestOptions = {}): Promise<Response> {
  const init: RequestInit = {};
  if (options.headers) init.headers = options.headers;
  if (options.credentials) init.credentials = options.credentials;
  if (options.referrerPolicy) init.referrerPolicy = options.referrerPolicy;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (options.timeout && options.timeout > 0) {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), options.timeout);
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', () => controller.abort(), {once: true});
    }
    init.signal = controller.signal;
  } else if (options.signal) {
    init.signal = options.signal;
  }
  let response: Response;
  try {
    response = await globalThis.fetch(url, init);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new ResponseError(response);
  return response;
}

export async function getJSON(url: string, options: RequestOptions = {}): Promise<any> {
  const response = await fetchOk(url, {...options, headers: {Accept: 'application/json', ...options.headers}});
  return response.json();
}

export async function getArrayBuffer(url: string, options: RequestOptions = {}): Promise<ArrayBuffer> {
  return (await fetchOk(url, options)).arrayBuffer();
}

/** Resolves a link of a service response; a relative `base` (same-origin service, dev proxy) is resolved against the page. */
export function resolveUrl(base: string, url: string): string {
  if (url.includes('://')) return url;
  return new URL(url, new URL(base, globalThis.location?.href)).href;
}

export type ImageLoadOptions = RequestOptions & {crossOrigin?: string | null};

function loadImageElement(url: string, options: ImageLoadOptions): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (options.crossOrigin !== undefined && options.crossOrigin !== null) image.crossOrigin = options.crossOrigin as 'anonymous' | 'use-credentials';
    if (options.referrerPolicy) image.referrerPolicy = options.referrerPolicy;
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Failed to load image: ' + url));
    image.src = url;
  });
}

/** Loads an image through `fetch` + `createImageBitmap` when available, else through an `Image` element. */
export async function loadImage(url: string, options: ImageLoadOptions = {}): Promise<CanvasImageSource> {
  const canFetch = typeof globalThis.fetch === 'function' && typeof createImageBitmap === 'function';
  if (!canFetch) {
    return loadImageElement(url, options);
  }
  try {
    const response = await fetchOk(url, {
      headers: options.headers,
      signal: options.signal,
      timeout: options.timeout,
      referrerPolicy: options.referrerPolicy,
      credentials: options.crossOrigin === 'use-credentials' ? 'include' : 'same-origin',
    });
    return await createImageBitmap(await response.blob());
  } catch (e) {
    if (e instanceof ResponseError || isAbortError(e) || options.signal?.aborted || typeof Image === 'undefined' || options.crossOrigin) {
      throw e;
    }
    // CORS failures still allow display (but not pixel access) through an Image element
    return loadImageElement(url, options);
  }
}

/** Runs async tasks with a bounded number of concurrent executions. */
export class RequestQueue {
  private running_ = 0;
  private waiting_: Array<() => void> = [];

  constructor(public maxConcurrent = 8) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.running_++;
        task().then(resolve, reject).finally(() => {
          this.running_--;
          this.waiting_.shift()?.();
        });
      };
      if (this.running_ < this.maxConcurrent) start();
      else this.waiting_.push(start);
    });
  }
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as any).name === 'AbortError';
}

export function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

/** Resolves with `promise`, or rejects with an AbortError as soon as `signal` aborts. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}
