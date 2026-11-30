/**
 * QR reading for the Counter view. Everything happens in the browser: camera frames and photos are
 * decoded on the device and never uploaded or stored.
 *
 * Camera frames use the native BarcodeDetector when the browser has one (fast, Chrome/Android),
 * otherwise jsQR on a downscaled canvas. Every decoded text goes through the strict
 * decodePayload() from the Visit pack, so only well-formed GNV1 payloads are accepted.
 * jsQR is loaded on first use, so it is not in the Counter page's first load.
 */
import { decodePayload, type QrPayload } from "@/lib/visit-pack";

/** About 8 frames a second is plenty for a QR held up to a counter camera. */
export const FRAME_INTERVAL_MS = 125;
/** Camera frames are scaled down to this width before jsQR, to keep older tablets responsive. */
export const MAX_FRAME_WIDTH = 720;
/** Photos are scaled down to fit this box before decoding. */
export const MAX_PHOTO_SIDE = 1600;
/** Larger photo files are refused before decoding. */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

export interface ImageLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type ScanResult = { kind: "ok"; payload: QrPayload } | { kind: "foreign" } | { kind: "none" };

/** Pasted codes may carry line breaks or spaces from chat apps; base64url never contains them. */
export function normaliseCode(raw: string): string {
  return raw.replace(/\s+/g, "");
}

/** Classifies decoded QR text: a valid Visit pack, some other code, or nothing read yet. */
export function interpret(text: string | null | undefined): ScanResult {
  if (text === null || text === undefined || text.trim() === "") return { kind: "none" };
  const payload = decodePayload(normaliseCode(text));
  return payload ? { kind: "ok", payload } : { kind: "foreign" };
}

type JsQr = typeof import("jsqr").default;
let jsQrModule: Promise<JsQr> | null = null;

/** jsQR, loaded once on first use (about 40 KB that a phone with BarcodeDetector never needs). */
function loadJsQr(): Promise<JsQr> {
  jsQrModule ??= import("jsqr").then((m) => m.default);
  return jsQrModule;
}

/** Reads QR text from RGBA pixels with jsQR. Returns null when no QR is found. */
export async function readQr(img: ImageLike): Promise<string | null> {
  if (img.width <= 0 || img.height <= 0 || img.data.length < img.width * img.height * 4) return null;
  const jsQR = await loadJsQr();
  const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
  return code ? code.data : null;
}

/** Target size that keeps the aspect ratio and fits within maxW × maxH (never upscales). */
export function fitSize(width: number, height: number, maxW: number, maxH: number = maxW): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const k = Math.min(1, maxW / width, maxH / height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

// --- Native BarcodeDetector (not yet in TypeScript's DOM lib) ---------------------------------

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource | ImageBitmap): Promise<DetectedBarcode[]>;
}
interface BarcodeDetectorCtor {
  new (opts?: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

/** A native QR detector when the browser supports one, else null (then jsQR is used). */
export async function nativeQrDetector(): Promise<BarcodeDetectorLike | null> {
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? ["qr_code"];
    if (!formats.includes("qr_code")) return null;
    return new Ctor({ formats: ["qr_code"] });
  } catch {
    return null;
  }
}

/** Reads one frame of a playing <video>. Reuses the given canvas for the jsQR path. */
export async function readVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  detector: BarcodeDetectorLike | null,
): Promise<string | null> {
  if (video.readyState < 2 || !video.videoWidth) return null;
  if (detector) {
    try {
      const found = await detector.detect(video);
      return found[0]?.rawValue ?? null;
    } catch {
      // Some implementations throw on a frame that is not ready yet; fall through to jsQR.
    }
  }
  const { width, height } = fitSize(video.videoWidth, video.videoHeight, MAX_FRAME_WIDTH);
  return readFromDrawable(video, width, height, canvas);
}

function readFromDrawable(
  source: CanvasImageSource,
  width: number,
  height: number,
  canvas: HTMLCanvasElement,
): Promise<string | null> | null {
  if (!width || !height) return null;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  return readQr(ctx.getImageData(0, 0, width, height));
}

/** Decodes a QR from a photo file on the device. The image is read into memory only. */
export async function readPhoto(file: Blob): Promise<string | null> {
  const canvas = document.createElement("canvas");
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file);
      try {
        const { width, height } = fitSize(bmp.width, bmp.height, MAX_PHOTO_SIDE);
        return readFromDrawable(bmp, width, height, canvas);
      } finally {
        bmp.close();
      }
    } catch {
      // Fall back to an <img> element below (e.g. older Safari with HEIC).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const { width, height } = fitSize(img.naturalWidth, img.naturalHeight, MAX_PHOTO_SIDE);
    return readFromDrawable(img, width, height, canvas);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type CameraError = "denied" | "noCamera" | "insecure" | "failed";

/** Maps getUserMedia failures to messages an officer can act on. */
export function cameraError(e: unknown): CameraError {
  const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "noCamera";
  if (name === "Insecure") return "insecure";
  return "failed";
}

/** Opens the back camera. Called only from a tap on "Start camera". */
export async function openCamera(): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error("camera needs a secure (https) page"), { name: "Insecure" });
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
}

/** Stops every track so the camera light goes off. Safe to call twice. */
export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}
