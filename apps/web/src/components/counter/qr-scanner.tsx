"use client";

import { Camera, CameraOff, ClipboardPaste, ImageUp } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import {
  cameraError,
  FRAME_INTERVAL_MS,
  interpret,
  MAX_PHOTO_BYTES,
  nativeQrDetector,
  openCamera,
  readPhoto,
  readVideoFrame,
  stopStream,
  type CameraError,
} from "@/lib/counter-qr";
import type { QrPayload } from "@/lib/visit-pack";

/** A Visit pack code is at most 2000 characters; leave room for pasted line breaks and spaces. */
const MAX_PASTE_CHARS = 2500;

type ScanError = "notGovnav" | "noQr" | "tooBig" | CameraError;

const ERROR_KEY: Record<ScanError, MessageKey> = {
  notGovnav: "counter.errNotGovnav",
  noQr: "counter.errNoQr",
  tooBig: "counter.errTooBig",
  denied: "counter.errDenied",
  noCamera: "counter.errNoCamera",
  insecure: "counter.errInsecure",
  failed: "counter.errCamera",
};

/**
 * Three ways to read a Visit pack: the camera (only after a tap), a photo of the QR, or the pasted
 * GNV1 text. All decoding happens on this device; frames and photos are never uploaded or kept.
 */
export function QrScanner({ onPayload }: { onPayload: (p: QrPayload) => void }) {
  const { t } = useI18n();
  const pasteId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped on every start/stop so a late getUserMedia or frame read from an old session is ignored.
  const sessionRef = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const [camera, setCamera] = useState<"off" | "starting" | "on">("off");
  const [error, setError] = useState<ScanError | null>(null);
  const [reading, setReading] = useState(false);
  const [pasted, setPasted] = useState("");

  const stop = useCallback(() => {
    sessionRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    setCamera("off");
  }, []);

  // Camera off when the officer leaves the page.
  useEffect(
    () => () => {
      sessionRef.current += 1;
      if (timerRef.current) clearTimeout(timerRef.current);
      stopStream(streamRef.current);
      streamRef.current = null;
    },
    [],
  );

  const accept = useCallback(
    (text: string | null): "ok" | "foreign" | "none" => {
      const r = interpret(text);
      if (r.kind === "ok") {
        setError(null);
        onPayload(r.payload);
      } else if (r.kind === "foreign") {
        setError("notGovnav");
      }
      return r.kind;
    },
    [onPayload],
  );

  const start = useCallback(async () => {
    stop();
    const session = sessionRef.current;
    setError(null);
    setCamera("starting");
    let stream: MediaStream;
    try {
      stream = await openCamera();
    } catch (e) {
      if (session === sessionRef.current) {
        setCamera("off");
        setError(cameraError(e));
      }
      return;
    }
    const video = videoRef.current;
    if (session !== sessionRef.current || !video) {
      stopStream(stream); // stopped or unmounted while the permission prompt was open
      return;
    }
    streamRef.current = stream;
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      /* autoplay is allowed for a muted, user-started stream; frames still arrive */
    }
    if (session !== sessionRef.current) return;
    setCamera("on");
    const detector = await nativeQrDetector();
    canvasRef.current ??= document.createElement("canvas");
    const canvas = canvasRef.current;

    const tick = async () => {
      if (session !== sessionRef.current) return;
      const text = await readVideoFrame(video, canvas, detector).catch(() => null);
      if (session !== sessionRef.current) return;
      if (text && accept(text) === "ok") {
        stop(); // got it: stop every track so the camera light goes off
        return;
      }
      timerRef.current = setTimeout(() => void tick(), FRAME_INTERVAL_MS);
    };
    void tick();
  }, [accept, stop]);

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_PHOTO_BYTES) {
      setError("tooBig");
      // Clear the input so picking the same (or a smaller) file again fires a change event.
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    stop();
    setError(null);
    setReading(true);
    try {
      const text = await readPhoto(file);
      if (accept(text) === "none") setError("noQr");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const onPaste = () => {
    if (accept(pasted) === "ok") setPasted("");
  };

  return (
    <section aria-labelledby="counter-scan" className="rounded-2xl bg-surface p-5 ring-1 ring-line print:hidden">
      <h2 id="counter-scan" className="text-lg font-bold">
        {t("counter.scanTitle")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("counter.cameraHint")}</p>

      <div className="mt-4 flex flex-wrap gap-2">
        {camera === "off" ? (
          <Button onClick={() => void start()}>
            <Camera aria-hidden className="size-5" />
            {t("counter.startCamera")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={stop}>
            <CameraOff aria-hidden className="size-5" />
            {t("counter.stopCamera")}
          </Button>
        )}
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={reading}>
          <ImageUp aria-hidden className="size-5" />
          {t("counter.uploadPhoto")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => void onPhoto(e.target.files?.[0])}
        />
      </div>

      <div className={camera === "off" ? "hidden" : "mt-4"}>
        <div className="relative overflow-hidden rounded-xl bg-ink">
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label={t("counter.cameraPreview")}
            className="aspect-video w-full object-cover"
          />
          <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-xl border-4 border-gold/80" />
        </div>
      </div>

      <p role="status" aria-live="polite" className="mt-2 min-h-6 text-sm text-muted">
        {camera === "on" ? t("counter.scanning") : reading ? t("counter.readingPhoto") : ""}
      </p>

      {error && (
        <p role="alert" className="mt-1 rounded-xl bg-primary/10 p-3 text-sm font-semibold text-primary">
          {t(ERROR_KEY[error])}
        </p>
      )}

      <form
        className="mt-4 border-t border-line pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          onPaste();
        }}
      >
        <h3 className="flex items-center gap-1.5 font-semibold">
          <ClipboardPaste aria-hidden className="size-4" />
          {t("counter.pasteCode")}
        </h3>
        <label htmlFor={pasteId} className="mt-1 block text-sm text-muted">
          {t("counter.pasteLabel")}
        </label>
        <textarea
          id={pasteId}
          rows={3}
          value={pasted}
          maxLength={MAX_PASTE_CHARS}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onChange={(e) => setPasted(e.target.value)}
          placeholder="GNV1:…"
          className="mt-1 w-full rounded-xl bg-surface-2 p-3 font-mono text-sm ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none"
        />
        <Button type="submit" variant="secondary" className="mt-2" disabled={!pasted.trim()}>
          {t("counter.pasteSubmit")}
        </Button>
      </form>
    </section>
  );
}
