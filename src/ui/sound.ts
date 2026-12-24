/** Plays the two wires that go to the loudspeaker. When time slows down, so does the music. */

const PLAYER = `registerProcessor('wires', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(48000); this.r = 0; this.n = 0; this.wait = true; this.last = 0;
    this.port.onmessage = (e) => { for (const v of e.data) { if (this.n >= this.buf.length) break; this.buf[(this.r + this.n++) % this.buf.length] = v; } }; }
  process(_, [[out]]) {
    // Keep a little in hand, so that a late delivery is not heard as a click.
    if (this.wait && this.n > 3200) this.wait = false;
    if (!this.wait && this.n > 9600) { this.r = (this.r + this.n - 4800) % this.buf.length; this.n = 4800; }
    for (let i = 0; i < out.length; i++) {
      if (!this.wait && this.n) { this.last = this.buf[this.r]; this.r = (this.r + 1) % this.buf.length; this.n--; } else { this.wait = true; this.last *= 0.999; }
      out[i] = this.last;
    }
    return true;
  }
});`;

export class Speaker {
  private ctx: AudioContext | undefined;
  private node: AudioWorkletNode | undefined;
  private volume: GainNode | undefined;

  async start(): Promise<void> {
    try {
      await this.open();
    } catch (e) {
      void this.ctx?.close();
      this.ctx = this.node = this.volume = undefined;
      throw e;
    }
  }
  private async open(): Promise<void> {
    if (this.ctx) {
      await this.ctx.resume();
      this.volume!.gain.setTargetAtTime(0.16, this.ctx.currentTime, 0.05);
      return;
    }
    const ctx = (this.ctx = new AudioContext({ sampleRate: 48000 })),
      url = URL.createObjectURL(new Blob([PLAYER], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    this.node = new AudioWorkletNode(ctx, 'wires', { numberOfInputs: 0, outputChannelCount: [1] });
    // A small speaker in a plastic box: no deep bass, no sharp fizz.
    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 110 }),
      lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 6800 }),
      box = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1300, gain: 4, Q: 0.8 });
    this.volume = new GainNode(ctx, { gain: 0.16 });
    this.node.connect(hp).connect(box).connect(lp).connect(this.volume).connect(ctx.destination);
    await ctx.resume();
  }
  stop(): void {
    if (this.ctx) this.volume?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
  }
  play(samples: Float32Array): void {
    this.node?.port.postMessage(samples, [samples.buffer]);
  }
}
