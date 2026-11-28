/**
 * Pure audio helpers for voice input. No browser APIs here, so they run in unit tests.
 *
 * The Gemini Live API takes raw 16-bit little-endian PCM at 16 kHz
 * (mime "audio/pcm;rate=16000"). Microphones usually run at 44.1 or 48 kHz in Float32,
 * so each chunk from the AudioWorklet is averaged down and converted here.
 */

export const LIVE_SAMPLE_RATE = 16_000;
export const LIVE_PCM_MIME = `audio/pcm;rate=${LIVE_SAMPLE_RATE}`;

function clampToInt16(sample: number): number {
  const s = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

/**
 * Float32 samples at `inputRate` -> 16-bit PCM at `outputRate`.
 *
 * Downsampling averages every input sample that falls inside each output sample's
 * window (a simple box filter), which keeps speech clear and avoids most aliasing.
 * Upsampling is not needed by the Live API and is rejected.
 */
export function downsampleToPcm16(
  input: Float32Array,
  inputRate: number,
  outputRate: number = LIVE_SAMPLE_RATE,
): Int16Array {
  if (!(inputRate > 0) || !(outputRate > 0)) throw new RangeError("sample rates must be positive");
  if (outputRate > inputRate) throw new RangeError("upsampling is not supported");
  if (input.length === 0) return new Int16Array(0);
  if (outputRate === inputRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = clampToInt16(input[i] ?? 0);
    return out;
  }
  const ratio = inputRate / outputRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j] ?? 0;
    out[i] = clampToInt16(end > start ? sum / (end - start) : (input[start] ?? 0));
  }
  return out;
}

/** Little-endian bytes of 16-bit PCM, base64-encoded for `sendRealtimeInput`. */
export function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i] ?? 0, true);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/** A 0..1 loudness for the level meter (RMS, lifted so normal speech fills most of the bar). */
export function levelOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.max(0, Math.min(1, Math.sqrt(rms) * 1.6));
}
