/**
 * Decides how many pixels to draw. Sharpness gives way before smoothness does, but only where giving way
 * helps: a phone that is saving its battery shows thirty pictures a second however blurred they are.
 */
export class Sharpness {
  /** 1 = every pixel the screen has */
  scale = 1;
  /** Even that was not enough: leave out the glow and the smooth edges as well. */
  plain = false;
  private last = 0;
  private average = 1 / 60;
  private slow = 0;
  private smooth = 0;
  /** seconds to leave things alone */
  private rest = 0;
  /** seconds of smoothness to see before asking for more; longer each time it turns out to be too much */
  private patience = 8;
  private trial: { was: number; before: number; left: number } | undefined;
  /** `weak`: there is no graphics card, so do not even try */
  constructor(weak = false) {
    if (weak) {
      this.scale = 0.5;
      this.plain = true;
      this.patience = 60;
    }
  }

  /** Say how long the last frame took, in seconds. Returns true if `scale` has changed. */
  frame(t: number): boolean {
    const before = this.last;
    this.last = t;
    if (t > 0.25 && before < 0.25) return false; // one long gap: somebody came back from another tab
    this.average += (Math.min(t, 2) - this.average) * Math.min(0.5, Math.max(0.05, t * 0.9));
    if (this.trial) {
      const { was, before } = this.trial;
      this.trial.left -= t;
      if (this.trial.left > 0) return false;
      this.trial = undefined;
      if (this.average < before * 0.88) return false;
      this.scale = was;
      this.rest = 45;
      return true; // it did not help, so put it back
    }
    if (this.rest > 0) {
      this.rest -= t;
      return false;
    }
    this.slow = this.average > 0.0235 ? this.slow + t : Math.max(0, this.slow - t * 2);
    if (this.slow > 1.2 && this.scale > 0.4) {
      this.trial = { was: this.scale, before: this.average, left: Math.max(1.3, this.average * 4) };
      this.scale = Math.max(0.35, this.scale * (this.average > 0.08 ? 0.55 : 0.8));
      this.slow = this.smooth = 0;
      return true;
    }
    if (this.slow > 3 && !this.plain && this.scale <= 0.4) {
      this.plain = true;
      this.slow = 0;
      return true;
    }
    this.smooth = this.average < 0.0185 && this.scale < 1 ? this.smooth + t : 0;
    if (this.smooth < this.patience) return false;
    this.smooth = 0;
    this.patience *= 2;
    this.scale = Math.min(1, this.scale / 0.8);
    return true;
  }
}
