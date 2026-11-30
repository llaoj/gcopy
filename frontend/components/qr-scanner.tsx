"use client";

import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";

export type CameraErrorReason = "denied" | "unavailable";

const MAX_SCAN_DIMENSION = 720;
const SCAN_INTERVAL_MS = 150;

async function openRearCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("unavailable");
  }
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
}

function classifyCameraError(err: unknown): CameraErrorReason {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "denied";
  }
  return "unavailable";
}

function decodeVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): string | null {
  if (
    video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
    video.videoWidth === 0 ||
    video.videoHeight === 0
  ) {
    return null;
  }

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }

  const scale = Math.min(
    1,
    MAX_SCAN_DIMENSION / Math.max(video.videoWidth, video.videoHeight),
  );
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  context.drawImage(video, 0, 0, width, height);
  const imageData = context.getImageData(0, 0, width, height);
  return (
    jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: "dontInvert",
    })?.data ?? null
  );
}

export default function QrScanner({
  onDetect,
  onError,
  hintText,
  loading = false,
}: {
  onDetect: (rawValue: string) => void;
  onError: (reason: CameraErrorReason) => void;
  hintText: string;
  loading?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onDetectRef = useRef(onDetect);
  const onErrorRef = useRef(onError);
  const [starting, setStarting] = useState(true);

  onDetectRef.current = onDetect;
  onErrorRef.current = onError;

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const video = videoRef.current;

    const cleanup = () => {
      active = false;
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (video) {
        video.srcObject = null;
      }
    };

    const start = async () => {
      try {
        stream = await openRearCamera();
      } catch (err) {
        if (active) {
          setStarting(false);
          onErrorRef.current(classifyCameraError(err));
        }
        return;
      }

      if (!active || !video) {
        cleanup();
        return;
      }

      video.srcObject = stream;
      await video.play().catch(() => {});
      if (!active) {
        cleanup();
        return;
      }
      setStarting(false);

      const canvas = document.createElement("canvas");
      intervalId = setInterval(() => {
        const result = decodeVideoFrame(video, canvas);
        if (result) {
          cleanup();
          onDetectRef.current(result);
        }
      }, SCAN_INTERVAL_MS);
    };

    void start();
    return cleanup;
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm opacity-70">{hintText}</p>
      <div className="relative w-full aspect-square sm:aspect-[4/3] overflow-hidden rounded-xl bg-neutral">
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          playsInline
          muted
          autoPlay
        />
        {(starting || loading) && (
          <div className="absolute inset-0 flex items-center justify-center bg-neutral/85">
            <span className="loading loading-spinner loading-md text-neutral-content" />
          </div>
        )}
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
        >
          <div className="relative h-[68%] aspect-square rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
            <span className="absolute top-0 left-0 h-5 w-5 rounded-tl-xl border-t-2 border-l-2 border-white/95" />
            <span className="absolute top-0 right-0 h-5 w-5 rounded-tr-xl border-t-2 border-r-2 border-white/95" />
            <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-xl border-b-2 border-l-2 border-white/95" />
            <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-xl border-b-2 border-r-2 border-white/95" />
            {!starting && !loading && <div className="qr-scan-line" />}
          </div>
        </div>
      </div>
    </div>
  );
}
