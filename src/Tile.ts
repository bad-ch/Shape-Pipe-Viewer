import Target from './events/Target';
import type {TileCoord} from './tilegrid/TileGrid';
import type {RequestQueue} from './net';

export const TileState = {IDLE: 0, LOADING: 1, LOADED: 2, ERROR: 3, EMPTY: 4} as const;
export type TileStateValue = (typeof TileState)[keyof typeof TileState];

/** `spv/Tile` – a loadable tile; `load()` resolves when the tile reached a final state (never rejects). */
export default abstract class Tile extends Target {
  tileCoord: TileCoord;
  state: TileStateValue;
  key = '';
  /** `Date.now()` of the last transition to the error state. */
  errorTime = 0;
  protected queue_: RequestQueue | null = null;
  private waiters_ = 0;
  private promise_: Promise<void> | null = null;

  constructor(tileCoord: TileCoord, state: TileStateValue = TileState.IDLE, queue?: RequestQueue) {
    super();
    this.tileCoord = tileCoord;
    this.state = state;
    this.queue_ = queue ?? null;
  }

  getKey(): string {
    return this.key + '/' + this.tileCoord;
  }

  getTileCoord(): TileCoord {
    return this.tileCoord;
  }

  getState(): TileStateValue {
    return this.state;
  }

  setState(state: TileStateValue): void {
    this.state = state;
    if (state === TileState.ERROR) this.errorTime = Date.now();
    this.dispatchEvent('change');
  }

  isFinal(): boolean {
    return this.state === TileState.LOADED || this.state === TileState.ERROR || this.state === TileState.EMPTY;
  }

  /**
   * Starts loading (idempotent, shared between callers) and resolves once the tile is in a final state.
   * Aborting `signal` only cancels a load that has not started yet and no other caller is waiting for.
   */
  load(signal?: AbortSignal): Promise<void> {
    if (this.isFinal() || signal?.aborted) return Promise.resolve();
    this.waiters_++;
    signal?.addEventListener('abort', () => this.waiters_--, {once: true});
    if (!this.promise_) {
      const run = async () => {
        if (this.waiters_ <= 0) {
          this.promise_ = null;
          return;
        }
        this.setState(TileState.LOADING);
        try {
          await this.doLoad();
        } catch {
          this.setState(TileState.ERROR);
        }
      };
      this.promise_ = this.queue_ ? this.queue_.run(run) : run();
    }
    return this.promise_.then(() => (this.isFinal() || signal?.aborted ? undefined : this.load(signal)));
  }

  /** Performs the actual loading and must set a final state (`LOADED`, `EMPTY`) or throw. */
  protected abstract doLoad(): Promise<void>;
}
