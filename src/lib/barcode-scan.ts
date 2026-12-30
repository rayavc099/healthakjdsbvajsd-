/**
 * The camera-scanning side of the barcode feature (P2-T06).
 *
 * WHAT THE CAMERA CAN AND CANNOT DO:
 *
 * The browser can read a barcode from the camera in two ways:
 *
 *   1. The `BarcodeDetector` API — a real, native barcode reader. It is
 *      only available on some browsers (Chromium on Android, mostly), and
 *      only over HTTPS or on localhost.
 *   2. A decoder we run ourselves over the camera frames.
 *
 * The FIRST is what we use when the browser has it. The SECOND is not
 * shipped: writing a barcode decoder is a big piece of software, and a
 * half-working one that misreads a code is worse than one that says
 * «این مرورگر اسکن نمی‌کند».
 *
 * SO THE SCREEN ALWAYS HAS A MANUAL PATH. The camera is a convenience, not
 * a requirement: the user can always type the number under the barcode.
 * This matters because the preview build of the app is served over plain
 * HTTP on a LAN address, where the browser refuses to give a page camera
 * access at all — and because many browsers simply do not ship a barcode
 * detector.
 *
 * The rules the scanner follows:
 *   - The camera is only ever started after the user asks for it, and it is
 *     always stopped again when the screen goes away.
 *   - A detected code is validated (digits, length, check digit) BEFORE it
 *     is looked up — a garbled frame must not reach the database.
 *   - The same code is never looked up twice in a row.
 */
import { normalizeBarcode, validateBarcode } from "./barcode";

/** The barcode formats the browser's detector is asked to look for. */
export const SUPPORTED_BARCODE_FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
] as const;

/** Why the camera could not be used — the screen says it in Persian. */
export type CameraProblem =
  | "unsupported"
  | "insecure-context"
  | "permission-denied"
  | "no-device"
  | "other";

export interface CameraSupport {
  /** Is there any chance the camera can be used at all? */
  canScan: boolean;
  /** Does this browser have a native barcode detector? */
  hasDetector: boolean;
  /** Why not, when `canScan` is false. */
  problem: CameraProblem | null;
  /** The Persian explanation, ready to show. */
  messageFa: string | null;
}

/**
 * What this browser can do.
 *
 * The camera needs a secure context (HTTPS, or localhost). On a plain-HTTP
 * LAN address — which is exactly how the preview build is served — the
 * browser will not expose `getUserMedia` at all, and the app says so
 * plainly instead of showing a dead black rectangle.
 */
export function checkCameraSupport(): CameraSupport {
  const hasDetector = typeof window !== "undefined" && "BarcodeDetector" in window;
  const hasMedia = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const secure =
    typeof window !== "undefined" &&
    (window.isSecureContext || window.location.hostname === "localhost");

  if (!secure) {
    return {
      canScan: false,
      hasDetector,
      problem: "insecure-context",
      messageFa:
        "دوربین در این آدرس در دسترس نیست (نشانی باید https باشد). بارکد را دستی وارد کنید.",
    };
  }
  if (!hasMedia) {
    return {
      canScan: false,
      hasDetector,
      problem: "unsupported",
      messageFa:
        "این مرورگر دسترسی به دوربین را پشتیبانی نمی‌کند. بارکد را دستی وارد کنید.",
    };
  }
  if (!hasDetector) {
    return {
      canScan: false,
      hasDetector: false,
      problem: "unsupported",
      messageFa:
        "این مرورگر خوانندهٔ بارکد ندارد. بارکد را دستی وارد کنید — نتیجهٔ یکسانی می‌گیرید.",
    };
  }
  return { canScan: true, hasDetector: true, problem: null, messageFa: null };
}

/** A frame the detector read. */
export interface DetectedBarcode {
  /** The digits, normalized. */
  rawValue: string;
  /** The format the browser reported (ean_13, upc_a, …). */
  format: string;
}

/**
 * The minimal shape of the browser's `BarcodeDetector`.
 *
 * It is declared here rather than pulled from a type package because the
 * API is still not in the standard TypeScript DOM library everywhere, and
 * the app must build on a machine that has never seen a barcode detector.
 */
export interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string; format: string }>>;
}

/**
 * Read one frame.
 *
 * Returns the FIRST code that passes validation — a frame can carry more
 * than one code, and a garbled one must not win over a good one.
 */
export async function detectBarcode(
  detector: BarcodeDetectorLike,
  source: CanvasImageSource,
): Promise<DetectedBarcode | null> {
  let results: Array<{ rawValue: string; format: string }>;
  try {
    results = await detector.detect(source);
  } catch {
    return null;
  }
  for (const result of results) {
    const digits = normalizeBarcode(result.rawValue ?? "");
    if (validateBarcode(digits).valid) {
      return { rawValue: digits, format: result.format };
    }
  }
  return null;
}

/**
 * The camera stream's constraints.
 *
 * The rear camera is asked for (`facingMode: "environment"`) so the code
 * on the pack is the one in front of the lens, and a modest resolution is
 * requested — a barcode is read from a small part of the frame, so a
 * huge stream only slows the page down.
 */
export function cameraConstraints(): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  };
}

/** The Persian text for a camera failure. */
export function cameraProblemMessageFa(problem: CameraProblem): string {
  switch (problem) {
    case "unsupported":
      return "این مرورگر اسکن بارکد را پشتیبانی نمی‌کند. بارکد را دستی وارد کنید.";
    case "insecure-context":
      return "دوربین فقط در نشانی https کار می‌کند. بارکد را دستی وارد کنید.";
    case "permission-denied":
      return "اجازهٔ دسترسی به دوربین داده نشد. بارکد را دستی وارد کنید.";
    case "no-device":
      return "دوربینی پیدا نشد. بارکد را دستی وارد کنید.";
    default:
      return "دوربین در دسترس نیست. بارکد را دستی وارد کنید.";
  }
}

/** Map a `getUserMedia` error onto our own problem type. */
export function cameraProblemFromError(error: unknown): CameraProblem {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "permission-denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no-device";
  return "other";
}
