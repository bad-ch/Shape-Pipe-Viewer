import type Source from '../source/Source';
import {abortError} from '../net';

export type Canvas = HTMLCanvasElement | OffscreenCanvas;
export type Ctx2D = CanvasRenderingContext2D;

/** Creates a canvas lazily (no DOM access at import time). */
export function createCanvas(width: number, height: number): Canvas {
  let canvas: Canvas;
  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  } else {
    throw new Error('No canvas implementation available');
  }
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function createContext(canvas: Canvas): Ctx2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas context not available');
  return ctx as Ctx2D;
}

export function createCanvasContext(width: number, height: number): Ctx2D {
  return createContext(createCanvas(width, height));
}

export function imageSize(image: CanvasImageSource): [number, number] {
  const i = image as any;
  return [i.naturalWidth || i.videoWidth || i.width || 0, i.naturalHeight || i.videoHeight || i.height || 0];
}

/**
 * Runs `draw` against `ctx`; when `ctx.globalAlpha < 1` the drawing is composed on an intermediate canvas
 * and blended once, so overlapping content of one layer does not show through itself.
 * The context state is saved/restored and its transform reset to the identity.
 */
export function withGroupAlpha(ctx: Ctx2D, width: number, height: number, draw: (ctx: Ctx2D) => void): void {
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const alpha = ctx.globalAlpha;
    if (alpha >= 1) {
      draw(ctx);
    } else if (alpha > 0) {
      const tmp = createCanvasContext(width, height);
      draw(tmp);
      ctx.drawImage(tmp.canvas as CanvasImageSource, 0, 0, width, height);
    }
  } finally {
    ctx.restore();
  }
}

/** Resolves true when the source is ready, false when it is in an error state (waits while loading). */
export function whenSourceReady(source: Source, signal?: AbortSignal): Promise<boolean> {
  const state = source.getState();
  if (state === 'ready') return Promise.resolve(true);
  if (state === 'error' || state === 'undefined') return Promise.resolve(false);
  return new Promise<boolean>((resolve, reject) => {
    const done = (value: boolean) => {
      source.un('change', onChange);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onChange = () => {
      const s = source.getState();
      if (s === 'ready') done(true);
      else if (s === 'error') done(false);
    };
    const onAbort = () => {
      source.un('change', onChange);
      reject(abortError());
    };
    source.on('change', onChange);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}
