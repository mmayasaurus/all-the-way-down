/**
 * Decides how many pixels to draw. Sharpness gives way before smoothness does, but only where giving way
 * helps: a phone that is saving its battery shows thirty pictures a second however blurred they are.
 */
export class Sharpness {
  /** 1 = every pixel the screen has */
  scale = 1;
  private average = 1 / 60;
  private slow = 0;
  private smooth = 0;
  /** seconds to leave things alone */
  private rest = 0;
  /** seconds of smoothness to see before asking for more; longer each time it turns out to be too much */
  private patience = 8;
  private trial: { was: number; before: number; left: number } | undefined;

  /** Say how long the last frame took, in seconds. Returns true if `scale` has changed. */
  frame(t: number): boolean {
    if (t > 0.4) return false;                                          // came back from another tab
    this.average += (t - this.average) * 0.05;
    if (this.trial) {
      const { was, before } = this.trial; this.trial.left -= t; if (this.trial.left > 0) return false;
      this.trial = undefined; if (this.average < before * 0.88) return false;
      this.scale = was; this.rest = 45; return true;                    // it did not help, so put it back
    }
    if (this.rest > 0) { this.rest -= t; return false; }
    this.slow = this.average > 0.0235 ? this.slow + t : Math.max(0, this.slow - t * 2);
    if (this.slow > 1.2 && this.scale > 0.4) { this.trial = { was: this.scale, before: this.average, left: 1.3 }; this.scale *= 0.8; this.slow = this.smooth = 0; return true; }
    this.smooth = this.average < 0.0185 && this.scale < 1 ? this.smooth + t : 0;
    if (this.smooth < this.patience) return false;
    this.smooth = 0; this.patience *= 2; this.scale = Math.min(1, this.scale / 0.8); return true;
  }
}
