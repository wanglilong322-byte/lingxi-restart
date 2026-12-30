// 40 ms batches of 16 kHz mono Int16 PCM for DashScope qwen3.8-omni-flash-realtime.
// Adapted from R4 mic.js; zero disk buffering.
class LingxiDuplexMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.acc = new Int16Array(640);
    this.n = 0;
    this.q = 0;
    this.sumSq = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (let i = 0; i < channel.length; i += 1) {
        this.q += 16000;
        if (this.q < sampleRate) continue;
        this.q -= sampleRate;
        const sample = Math.max(-1, Math.min(1, channel[i]));
        const int16 = Math.round(sample * 32767);
        this.acc[this.n++] = int16;
        this.sumSq += sample * sample;
        if (this.n === 640) {
          const level = Math.min(1, Math.sqrt(this.sumSq / 640) * 4.5);
          const out = this.acc;
          this.port.postMessage({ pcm: out, level }, [out.buffer]);
          this.acc = new Int16Array(640);
          this.n = 0;
          this.sumSq = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("lingxi-duplex-mic", LingxiDuplexMic);
