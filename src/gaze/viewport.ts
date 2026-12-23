/**
 * Screen ↔ viewport. Pages are not told where they sit on the screen, but every
 * pointer event carries both coordinate systems, which gives the exact offset.
 */
export class ViewportMap {
  private offset: { x: number; y: number; scale: number; key: string } | null = null;

  private key = () => `${screenX},${screenY},${outerWidth},${outerHeight},${innerWidth},${innerHeight},${devicePixelRatio}`;

  /** Screen CSS px per page CSS px: browser zoom changes it. */
  private scale = () =>
    this.measured?.key === this.key() ? this.measured.v : (outerWidth > 0 && innerWidth > 0 ? Math.max(0.25, Math.min(5, outerWidth / innerWidth)) : 1);

  private anchor: { c: number; s: number; key: string } | null = null;
  private measured: { v: number; key: string } | null = null;

  learn = (e: { clientX: number; clientY: number; screenX: number; screenY: number }) => {
    const key = this.key();
    // Two pointer positions far apart give the true scale, even with a side panel open.
    if (this.anchor?.key !== key) this.anchor = { c: e.clientX, s: e.screenX, key };
    else if (Math.abs(e.clientX - this.anchor.c) > 120) this.measured = { v: (e.screenX - this.anchor.s) / (e.clientX - this.anchor.c), key };
    const scale = this.scale();
    this.offset = { x: e.screenX - e.clientX * scale, y: e.screenY - e.clientY * scale, scale, key: this.key() };
  };

  /** True once measured from a real pointer event for the current window layout. */
  get exact() {
    return this.offset?.key === this.key();
  }

  toViewport(sx: number, sy: number) {
    const scale = this.scale();
    // Until the pointer moves, assume side borders are even and the toolbar is on top.
    const o = this.exact ? this.offset! : { x: screenX + (outerWidth - innerWidth * scale) / 2, y: screenY + (outerHeight - innerHeight * scale), scale };
    return { x: (sx - o.x) / o.scale, y: (sy - o.y) / o.scale };
  }

  toScreen(x: number, y: number) {
    const a = this.toViewport(0, 0), s = this.exact ? this.offset!.scale : this.scale();
    return { x: (x - a.x) * s, y: (y - a.y) * s };
  }
}
