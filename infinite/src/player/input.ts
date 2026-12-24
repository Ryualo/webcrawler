/** Keyboard, mouse and pointer lock, with drag-to-look where locking is not available. */
export class Input {
  readonly keys = new Set<string>();
  dx = 0;
  dy = 0;
  locked = false;
  /** Pointer lock was refused or does not exist: look by dragging. */
  fallback = false;
  enabled = false;
  onLockLost: () => void = () => {};
  onPause: () => void = () => {};
  onInteract: () => void = () => {};
  onJournal: () => void = () => {};
  onStats: () => void = () => {};
  private drag = false;
  private pressAt = 0;
  private moved = 0;
  private off: (() => void)[] = [];
  private wantLock = false;

  constructor(private el: HTMLElement) {
    const on = <K extends keyof DocumentEventMap>(t: Document | Window | HTMLElement, k: K | string, f: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(k as string, f as EventListener, o);
      this.off.push(() => t.removeEventListener(k as string, f as EventListener, o));
    };
    on(document, 'keydown', (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      if (e.code === 'F3') { e.preventDefault(); this.onStats(); return; }
      if (e.code === 'Escape' && (this.fallback || !this.enabled)) { if (!e.repeat) this.onPause(); return; }
      if (!this.enabled) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyE') this.onInteract();
        if (e.code === 'KeyJ' || e.code === 'Tab') this.onJournal();
        if (e.code === 'KeyP') this.onPause();
      }
      this.keys.add(e.code);
    });
    on(document, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code));
    on(window, 'blur', () => this.keys.clear());
    on(document, 'pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.el;
      if (was && !this.locked) { this.keys.clear(); if (this.enabled) this.onLockLost(); }
    });
    on(document, 'pointerlockerror', () => this.useFallback());
    on(document, 'mousemove', (e: MouseEvent) => {
      if (!this.enabled) return;
      if (this.locked || (this.fallback && this.drag)) {
        // Some browsers emit a single enormous delta when the lock engages.
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        this.dx += e.movementX;
        this.dy += e.movementY;
        this.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      }
    });
    on(this.el, 'mousedown', (e: MouseEvent) => {
      if (!this.enabled || e.button !== 0) return;
      if (this.fallback) { this.drag = true; this.moved = 0; this.pressAt = performance.now(); }
      else if (!this.locked) this.lock();
      else this.onInteract();
    });
    on(document, 'mouseup', () => {
      if (this.drag && this.moved < 5 && performance.now() - this.pressAt < 300) this.onInteract();
      this.drag = false;
    });
    on(this.el, 'contextmenu', (e: Event) => e.preventDefault());
  }

  private useFallback() {
    if (!this.wantLock) return;
    this.fallback = true;
  }

  lock() {
    this.wantLock = true;
    if (this.fallback) return;
    if (!this.el.requestPointerLock) { this.fallback = true; return; }
    try {
      const p = this.el.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.((e: Error) => {
        // Browsers refuse a new lock for about a second after Escape; that is not a lack of support.
        if (e.name === 'NotSupportedError' || e.name === 'SecurityError' || e.name === 'NotAllowedError' && !document.hasFocus()) this.useFallback();
        else setTimeout(() => { if (this.enabled && !this.locked) this.el.requestPointerLock()?.catch?.(() => this.useFallback()); }, 1300);
      });
    } catch {
      this.fallback = true;
    }
  }
  unlock() {
    this.wantLock = false;
    this.drag = false;
    this.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  take(): [number, number] {
    const r: [number, number] = [this.dx, this.dy];
    this.dx = this.dy = 0;
    return r;
  }
  held(...codes: string[]) { return codes.some((c) => this.keys.has(c)); }
  dispose() { this.off.forEach((f) => f()); }
}
