/**
 * P2-T06 — the camera side of the barcode feature.
 *
 * The promises this suite checks:
 *   - the camera is a CONVENIENCE, never a requirement: on a browser
 *     without a barcode detector, or on a plain-HTTP address where the
 *     browser refuses camera access, the screen says so and the manual
 *     path carries on;
 *   - a detected code is validated BEFORE it is looked up — a garbled
 *     frame must never reach the database;
 *   - every camera failure has a Persian explanation that points at the
 *     manual path.
 */
import { describe, expect, it } from "vitest";
import {
  cameraConstraints,
  cameraProblemFromError,
  cameraProblemMessageFa,
  checkCameraSupport,
  detectBarcode,
  SUPPORTED_BARCODE_FORMATS,
  type BarcodeDetectorLike,
} from "./barcode-scan";

/** A detector that always returns the codes it was given. */
function fakeDetector(codes: string[]): BarcodeDetectorLike {
  return {
    async detect() {
      return codes.map((rawValue) => ({ rawValue, format: "ean_13" }));
    },
  };
}

describe("P2-T06 — what the camera can do", () => {
  it("asks for the rear camera at a modest resolution", () => {
    const constraints = cameraConstraints();
    expect(constraints.audio).toBe(false);
    const video = constraints.video as MediaTrackConstraints;
    expect(video.facingMode).toEqual({ ideal: "environment" });
    expect(video.width).toEqual({ ideal: 1280 });
  });

  it("asks for the retail barcode formats", () => {
    expect(SUPPORTED_BARCODE_FORMATS).toContain("ean_13");
    expect(SUPPORTED_BARCODE_FORMATS).toContain("ean_8");
    expect(SUPPORTED_BARCODE_FORMATS).toContain("upc_a");
  });
});

describe("P2-T06 — reading a frame", () => {
  it("accepts a good code", async () => {
    const found = await detectBarcode(fakeDetector(["4062139005864"]), {} as CanvasImageSource);
    expect(found).not.toBeNull();
    expect(found!.rawValue).toBe("4062139005864");
  });

  it("cleans the code the browser gave us", async () => {
    const found = await detectBarcode(fakeDetector([" 406 213 900 5864 "]), {} as CanvasImageSource);
    expect(found!.rawValue).toBe("4062139005864");
  });

  it("refuses a garbled code — it never reaches the database", async () => {
    const found = await detectBarcode(fakeDetector(["4062139005865"]), {} as CanvasImageSource);
    expect(found).toBeNull();
  });

  it("skips a bad code and takes the good one in the same frame", async () => {
    const found = await detectBarcode(
      fakeDetector(["4062139005865", "20047559"]),
      {} as CanvasImageSource,
    );
    expect(found!.rawValue).toBe("20047559");
  });

  it("returns nothing when the frame has no code", async () => {
    const found = await detectBarcode(fakeDetector([]), {} as CanvasImageSource);
    expect(found).toBeNull();
  });

  it("returns nothing when the detector throws", async () => {
    const broken: BarcodeDetectorLike = {
      async detect() {
        throw new Error("frame not ready");
      },
    };
    const found = await detectBarcode(broken, {} as CanvasImageSource);
    expect(found).toBeNull();
  });
});

describe("P2-T06 — the manual path always works", () => {
  it("says the browser cannot scan when there is no detector", () => {
    // No window at all — a server-side render, or a browser without the API.
    const support = checkCameraSupport();
    expect(support.canScan).toBe(false);
    expect(support.hasDetector).toBe(false);
    expect(support.messageFa).toBeTruthy();
    expect(support.messageFa!).toContain("دستی");
  });

  it("explains every camera failure in Persian, and points at the manual path", () => {
    for (const problem of ["unsupported", "insecure-context", "permission-denied", "no-device", "other"] as const) {
      const message = cameraProblemMessageFa(problem);
      expect(message).toBeTruthy();
      expect(message).toContain("دستی");
    }
  });

  it("names the reason the browser gave", () => {
    expect(cameraProblemFromError({ name: "NotAllowedError" })).toBe("permission-denied");
    expect(cameraProblemFromError({ name: "NotFoundError" })).toBe("no-device");
    expect(cameraProblemFromError({ name: "OverconstrainedError" })).toBe("no-device");
    expect(cameraProblemFromError(new Error("boom"))).toBe("other");
    expect(cameraProblemFromError(null)).toBe("other");
  });
});
