// Real-time drone voice (AudioWorklet). Renders the same physics voice as the offline meter signal,
// driven every animation frame by per-motor RPM targets, propagation gain and Doppler factor.
// Also runs an A-weighted FAST (125 ms) level meter on the actual output pressure signal.
import { Voice } from '../engine/voice.mjs';
import { weighting } from '../wav-analysis.mjs';
const P0 = 20e-6;

class DroneVoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voice = null; this.ctrl = { rpm: null, gain: 1, dop: 1, bg: 1 }; this.master = 1;
    this.aw = weighting(sampleRate); this.ms = 0; this.kF = 1 - Math.exp(-1 / (0.125 * sampleRate));
    this.count = 0; this.buf = new Float32Array(128); this.fadeIn = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'load') {
        const old = this.voice;
        const v = new Voice(data.data, { fs: sampleRate, seed: 11, feel: data.feel || {}, noise: { z: data.noise }, background: data.background ? { z: data.background } : null });
        if (old && old.rpm.length === v.rpm.length) {
          // Seamless hand-over: keep spool state, phases, broadband read heads and control processes.
          v.rpm.set(old.rpm); v.theta.set(old.theta); v.state = { ...old.state }; v.fast.set(old.fast); v.turb.set(old.turb);
          for (let i = 0; i < v.read.length; i++) v.read[i] = old.read[i] % (data.noise.length || 1);
        } else if (data.startRpm != null) v.rpm.fill(data.startRpm);
        this.voice = v;
        if (!old) this.fadeIn = 0;
      } else if (data.type === 'ctrl') Object.assign(this.ctrl, data.ctrl);
      else if (data.type === 'master') this.master = data.value;
    };
  }
  process(_, outputs) {
    const out = outputs[0][0];
    if (!out) return true;
    const n = out.length;
    if (this.buf.length < n) this.buf = new Float32Array(n);
    const z = this.buf; z.fill(0, 0, n);
    if (this.voice) this.voice.render(n, { z }, this.ctrl);
    for (let i = 0; i < n; i++) { const y = this.aw(z[i]); this.ms += this.kF * (y * y - this.ms); }
    this.count += n;
    if (this.count >= sampleRate / 10) { this.count = 0; this.port.postMessage({ laf: 10 * Math.log10(this.ms / (P0 * P0) + 1e-30) }); }
    const g = this.master;
    for (let i = 0; i < n; i++) {
      if (this.fadeIn < 1) this.fadeIn = Math.min(1, this.fadeIn + 1 / (0.05 * sampleRate));
      out[i] = z[i] * g * this.fadeIn;
    }
    return true;
  }
}
registerProcessor('drone-voice', DroneVoiceProcessor);
