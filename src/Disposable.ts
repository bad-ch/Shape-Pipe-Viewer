/** Base class for objects that need explicit cleanup (`spv/Disposable`). */
export default class Disposable {
  protected disposed = false;

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.disposeInternal();
    }
  }

  protected disposeInternal(): void {}
}
