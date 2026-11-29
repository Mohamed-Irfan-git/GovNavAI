/*
 * GovNavAI voice input: AudioWorklet that hands microphone samples to the page.
 *
 * It batches the 128-sample render quanta into ~64 ms chunks of mono Float32 and posts
 * them (transferred, not copied) to the main thread, which downsamples them to 16 kHz
 * 16-bit PCM for the Gemini Live API. Nothing is recorded or stored here.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // ~64 ms at the context's rate (3072 samples at 48 kHz).
    this.size = Math.max(1024, Math.round(sampleRate * 0.064));
    this.buffer = new Float32Array(this.size);
    this.filled = 0;
    this.active = true;
    this.port.onmessage = (event) => {
      if (event.data === "stop") this.active = false;
    };
  }

  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channels = input.length;
    const frames = input[0].length;
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (let c = 0; c < channels; c++) sum += input[c][i];
      this.buffer[this.filled++] = sum / channels;
      if (this.filled === this.size) {
        const chunk = this.buffer;
        this.port.postMessage(chunk, [chunk.buffer]);
        this.buffer = new Float32Array(this.size);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("govnav-pcm-capture", PcmCaptureProcessor);
