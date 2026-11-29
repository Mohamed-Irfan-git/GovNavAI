import { describe, expect, it } from "vitest";
import { downsampleToPcm16, levelOf, LIVE_PCM_MIME, pcm16ToBase64 } from "./voice-pcm";

describe("downsampleToPcm16", () => {
  it("turns 48 kHz into 16 kHz (one output sample per three inputs)", () => {
    const input = new Float32Array(4800).fill(0.5);
    const out = downsampleToPcm16(input, 48_000, 16_000);
    expect(out).toBeInstanceOf(Int16Array);
    expect(out.length).toBe(1600);
    expect(out[0]).toBe(Math.round(0.5 * 0x7fff));
  });

  it("averages each window (box filter)", () => {
    const input = new Float32Array([0, 0.3, 0.6, -0.3, -0.3, -0.3]);
    const out = downsampleToPcm16(input, 48_000, 16_000);
    expect(Array.from(out)).toEqual([Math.round(0.3 * 0x7fff), Math.round(-0.3 * 0x8000)]);
  });

  it("handles non-integer ratios such as 44.1 kHz", () => {
    const out = downsampleToPcm16(new Float32Array(4410), 44_100, 16_000);
    expect(out.length).toBe(1600);
  });

  it("clamps to the 16-bit range and treats NaN as silence", () => {
    const out = downsampleToPcm16(new Float32Array([2, -2, Number.NaN]), 16_000, 16_000);
    expect(Array.from(out)).toEqual([32767, -32768, 0]);
  });

  it("returns an empty buffer for empty input and rejects upsampling", () => {
    expect(downsampleToPcm16(new Float32Array(0), 48_000).length).toBe(0);
    expect(() => downsampleToPcm16(new Float32Array(10), 8_000, 16_000)).toThrow(RangeError);
    expect(() => downsampleToPcm16(new Float32Array(10), 0)).toThrow(RangeError);
  });
});

describe("pcm16ToBase64", () => {
  it("encodes little-endian 16-bit samples", () => {
    // 1 -> 01 00, -1 -> ff ff, 0x1234 -> 34 12
    const b64 = pcm16ToBase64(new Int16Array([1, -1, 0x1234]));
    expect(Array.from(atob(b64), (c) => c.charCodeAt(0))).toEqual([0x01, 0x00, 0xff, 0xff, 0x34, 0x12]);
  });

  it("copes with long chunks", () => {
    const b64 = pcm16ToBase64(new Int16Array(40_000));
    expect(atob(b64).length).toBe(80_000);
  });

  it("uses the Live API mime type", () => {
    expect(LIVE_PCM_MIME).toBe("audio/pcm;rate=16000");
  });
});

describe("levelOf", () => {
  it("is 0 for silence and grows with loudness, capped at 1", () => {
    expect(levelOf(new Float32Array(128))).toBe(0);
    const quiet = levelOf(new Float32Array(128).fill(0.01));
    const loud = levelOf(new Float32Array(128).fill(0.3));
    expect(quiet).toBeGreaterThan(0);
    expect(loud).toBeGreaterThan(quiet);
    expect(levelOf(new Float32Array(128).fill(1))).toBe(1);
  });
});
