/**
 * AudioWorklet source for a single DJ deck "turntable".
 * Supports: variable-rate playback (incl. reverse for scratching), vinyl-style
 * scratch following (position target), pitch bend, loops, beat-rolls with slip,
 * vinyl brake / backspin, and a granular pitch shifter for KEY SHIFT and
 * MASTER TEMPO (key lock).
 *
 * The processor is shipped as a string and loaded through a Blob URL, so it
 * works identically in Vite dev and production builds.
 */
export const DECK_WORKLET_SOURCE = /* js */ `
class DjDeckProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = null; this.R = null; this.len = 0; this.srRatio = 1;
    this.pos = 0; this.playing = false;
    this.baseRate = 1; this.bend = 0; this.cur = 0;
    this.scratching = false; this.scratchTarget = 0;
    this.brake = 0; this.brakeFactor = 1; this.spinning = false;
    this.loopOn = false; this.loopIn = 0; this.loopOut = 0;
    this.rollOn = false; this.rollIn = 0; this.rollLen = 0; this.slipPos = 0;
    this.keyShift = 0; this.masterTempo = false;
    // granular pitch shifter state
    this.psN = 8192; this.psW = 2400;
    this.psL = new Float32Array(this.psN); this.psR = new Float32Array(this.psN);
    this.psWrite = 0; this.psPhase = 0;
    this.reportCounter = 0; this.ended = false;
    this.port.onmessage = (e) => this.onMsg(e.data);
  }

  onMsg(m) {
    switch (m.type) {
      case 'load':
        this.L = m.L; this.R = m.R || m.L; this.len = this.L.length;
        this.srRatio = m.sr / sampleRate;
        this.pos = 0; this.playing = false; this.cur = 0; this.loopOn = false; this.rollOn = false;
        this.brakeFactor = 1; this.brake = 0; this.spinning = false; this.ended = false;
        break;
      case 'unload': this.L = null; this.R = null; this.len = 0; this.playing = false; break;
      case 'play': this.playing = true; this.brake = 0; this.brakeFactor = 1; this.spinning = false; this.ended = false; break;
      case 'pause': this.playing = false; break;
      case 'seek': this.pos = Math.max(0, Math.min(this.len - 1, m.pos)); this.slipPos = this.pos; if (m.hard) this.cur = this.playing ? this.cur : 0; break;
      case 'rate': this.baseRate = m.rate; break;
      case 'bend': this.bend = m.bend; break;
      case 'scratchStart': this.scratching = true; this.scratchTarget = this.pos; break;
      case 'scratchDelta': this.scratchTarget += m.d; break;
      case 'scratchEnd': this.scratching = false; break;
      case 'searchDelta': this.pos = Math.max(0, Math.min(this.len - 1, this.pos + m.d)); if (this.scratching) this.scratchTarget = this.pos; break;
      case 'loop': this.loopOn = m.on; this.loopIn = m.inS; this.loopOut = m.outS; break;
      case 'roll':
        if (m.on) { this.rollOn = true; this.rollIn = m.inS; this.rollLen = Math.max(64, m.lenS); this.slipPos = this.pos; if (m.inS !== undefined) this.pos = m.inS; }
        else if (this.rollOn) { this.rollOn = false; this.pos = this.slipPos; }
        break;
      case 'brake': this.brake = m.dur > 0 ? 1 / (m.dur * sampleRate) : 1; break;
      case 'backspin': this.spinning = true; this.cur = -Math.abs(m.speed || 3.5); this.spinDecay = 1 / ((m.dur || 1.2) * sampleRate); break;
      case 'key': this.keyShift = m.semi; break;
      case 'masterTempo': this.masterTempo = !!m.on; break;
    }
  }

  readHermite(buf, x) {
    const i = Math.floor(x); const f = x - i;
    const n = this.len;
    const xm1 = buf[i > 0 ? i - 1 : 0];
    const x0 = buf[i < n ? i : n - 1];
    const x1 = buf[i + 1 < n ? i + 1 : n - 1];
    const x2 = buf[i + 2 < n ? i + 2 : n - 1];
    const c = (x1 - xm1) * 0.5;
    const v = x0 - x1;
    const w = c + v;
    const a = w + v + (x2 - x0) * 0.5;
    const b = w + a;
    return ((a * f - b) * f + c) * f + x0;
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const oL = out[0]; const oR = out[1] || out[0];
    const frames = oL.length;
    if (!this.L || this.len < 4) {
      for (let i = 0; i < frames; i++) { oL[i] = 0; oR[i] = 0; }
      return true;
    }
    const sr = sampleRate;
    const kP = 1 / (0.010 * sr);
    const effTempo = Math.abs(this.baseRate) || 1;
    let pitchRatio = Math.pow(2, this.keyShift / 12);
    if (this.masterTempo) pitchRatio /= effTempo;
    const doShift = !this.scratching && !this.spinning && Math.abs(pitchRatio - 1) > 0.002 && this.playing;
    const N = this.psN, W = this.psW;

    for (let i = 0; i < frames; i++) {
      let desired;
      if (this.scratching) {
        const err = this.scratchTarget - this.pos;
        desired = Math.max(-14, Math.min(14, err * kP / this.srRatio));
        this.cur += (desired - this.cur) * 0.012;
      } else if (this.spinning) {
        this.cur += this.spinDecay * 3.5;
        if (this.cur >= 0) { this.cur = 0; this.spinning = false; this.playing = false; }
      } else {
        if (this.brake > 0 && this.playing) {
          this.brakeFactor -= this.brake;
          if (this.brakeFactor <= 0) { this.brakeFactor = 1; this.brake = 0; this.playing = false; this.cur = 0; }
        }
        desired = this.playing ? (this.baseRate + this.bend) * (this.brake > 0 ? this.brakeFactor : 1) : 0;
        this.cur += (desired - this.cur) * (this.brake > 0 ? 1 : 0.02);
      }

      const step = this.cur * this.srRatio;
      this.pos += step;
      if (this.rollOn) {
        this.slipPos += (this.playing ? this.baseRate : 0) * this.srRatio;
        if (step > 0 && this.pos >= this.rollIn + this.rollLen) this.pos -= this.rollLen;
      } else if (this.loopOn && step > 0 && this.loopOut > this.loopIn && this.pos >= this.loopOut) {
        this.pos -= (this.loopOut - this.loopIn);
      }
      if (this.pos >= this.len - 2) {
        this.pos = this.len - 2;
        if (this.playing && !this.scratching) { this.playing = false; this.ended = true; this.port.postMessage({ type: 'ended' }); }
      } else if (this.pos < 0) { this.pos = 0; }

      let sL = 0, sR = 0;
      const speed = Math.abs(this.cur);
      if (speed > 0.0005) {
        sL = this.readHermite(this.L, this.pos);
        sR = this.readHermite(this.R, this.pos);
        // soften low-speed "rumble" while scratching very slowly
        if (speed < 0.08) { const g = speed / 0.08; sL *= g; sR *= g; }
      }

      if (doShift) {
        this.psL[this.psWrite] = sL; this.psR[this.psWrite] = sR;
        this.psPhase += (1 - pitchRatio) / W;
        if (this.psPhase >= 1) this.psPhase -= 1; else if (this.psPhase < 0) this.psPhase += 1;
        const p1 = this.psPhase; const p2 = (p1 + 0.5) % 1;
        const d1 = p1 * W + 2; const d2 = p2 * W + 2;
        const g1 = 1 - Math.abs(2 * p1 - 1); const g2 = 1 - Math.abs(2 * p2 - 1);
        let r1 = this.psWrite - d1; if (r1 < 0) r1 += N;
        let r2 = this.psWrite - d2; if (r2 < 0) r2 += N;
        const i1 = Math.floor(r1), f1 = r1 - i1, j1 = (i1 + 1) % N;
        const i2 = Math.floor(r2), f2 = r2 - i2, j2 = (i2 + 1) % N;
        sL = (this.psL[i1] + (this.psL[j1] - this.psL[i1]) * f1) * g1 + (this.psL[i2] + (this.psL[j2] - this.psL[i2]) * f2) * g2;
        sR = (this.psR[i1] + (this.psR[j1] - this.psR[i1]) * f1) * g1 + (this.psR[i2] + (this.psR[j2] - this.psR[i2]) * f2) * g2;
        this.psWrite = (this.psWrite + 1) % N;
      }
      oL[i] = sL; oR[i] = sR;
    }

    this.reportCounter += frames;
    if (this.reportCounter >= 1024) {
      this.reportCounter = 0;
      this.port.postMessage({ type: 'pos', pos: this.pos, rate: this.cur, playing: this.playing, t: currentTime, slip: this.rollOn ? this.slipPos : -1 });
    }
    return true;
  }
}
registerProcessor('dj-deck', DjDeckProcessor);
`;
