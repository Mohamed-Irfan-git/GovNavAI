import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { cameraError, fitSize, interpret, normaliseCode, readQr, type ImageLike } from "./counter-qr";
import { encodePayload, type QrPayload } from "./visit-pack";

const payload: QrPayload = {
  v: 1,
  p: "income-certificate",
  o: "ds-kuruwita",
  c: ["application-form", "nic"],
  d: 9,
  f: "imbulpe-ds-income-certificate-request",
  fp: 88,
  n: "R. M. K. රත්නායක",
  l: "si",
  t: "2026-11-24",
};

/** Renders text as a QR code into RGBA pixels, like a camera frame or a photo would give. */
function qrImage(text: string, scale = 4, quiet = 4): ImageLike {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = modules.size;
  const side = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules.get(r, c)) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const px = ((r + quiet) * scale + y) * side + (c + quiet) * scale + x;
          data[px * 4] = 0;
          data[px * 4 + 1] = 0;
          data[px * 4 + 2] = 0;
        }
      }
    }
  }
  return { data, width: side, height: side };
}

describe("counter QR reading", () => {
  it("round-trips a Visit pack: encode → QR pixels → jsQR → decodePayload", async () => {
    const text = encodePayload(payload);
    const read = await readQr(qrImage(text));
    expect(read).toBe(text);
    expect(interpret(read)).toEqual({ kind: "ok", payload });
  });

  it("reads a light-on-dark (inverted) code too", async () => {
    const img = qrImage(encodePayload(payload));
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = 255 - img.data[i]!;
      img.data[i + 1] = 255 - img.data[i + 1]!;
      img.data[i + 2] = 255 - img.data[i + 2]!;
    }
    expect(interpret(await readQr(img))).toEqual({ kind: "ok", payload });
  });

  it("rejects QR codes that are not GovNavAI Visit packs", async () => {
    for (const text of ["https://example.com/pay", "WIFI:S:office;T:WPA;P:secret;;", "GNV2:e30"]) {
      const read = await readQr(qrImage(text));
      expect(read).toBe(text);
      expect(interpret(read)).toEqual({ kind: "foreign" });
    }
  });

  it("finds nothing in a blank frame", async () => {
    const blank: ImageLike = { data: new Uint8ClampedArray(64 * 64 * 4).fill(255), width: 64, height: 64 };
    expect(await readQr(blank)).toBeNull();
    expect(interpret(await readQr(blank))).toEqual({ kind: "none" });
  });

  it("ignores malformed pixel buffers", async () => {
    expect(await readQr({ data: new Uint8ClampedArray(10), width: 64, height: 64 })).toBeNull();
    expect(await readQr({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toBeNull();
  });

  it("accepts pasted codes with line breaks or spaces", () => {
    const text = encodePayload(payload);
    const pasted = `  ${text.slice(0, 20)}\n${text.slice(20, 40)} ${text.slice(40)}\n`;
    expect(normaliseCode(pasted)).toBe(text);
    expect(interpret(pasted)).toEqual({ kind: "ok", payload });
    expect(interpret("   ")).toEqual({ kind: "none" });
    expect(interpret("hello")).toEqual({ kind: "foreign" });
  });
});

describe("frame sizing", () => {
  it("scales down, keeps the aspect ratio and never upscales", () => {
    expect(fitSize(1920, 1080, 720)).toEqual({ width: 720, height: 405 });
    expect(fitSize(400, 300, 720)).toEqual({ width: 400, height: 300 });
    expect(fitSize(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitSize(0, 100, 720)).toEqual({ width: 0, height: 0 });
  });
});

describe("camera errors", () => {
  it("tells permission problems apart from missing cameras", () => {
    expect(cameraError({ name: "NotAllowedError" })).toBe("denied");
    expect(cameraError({ name: "SecurityError" })).toBe("denied");
    expect(cameraError({ name: "NotFoundError" })).toBe("noCamera");
    expect(cameraError({ name: "OverconstrainedError" })).toBe("noCamera");
    expect(cameraError({ name: "Insecure" })).toBe("insecure");
    expect(cameraError(new Error("boom"))).toBe("failed");
    expect(cameraError(null)).toBe("failed");
  });
});
