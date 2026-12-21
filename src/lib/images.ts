import { z } from "zod";

export const IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
// Vercel rejects request bodies over 4.5 MB before our route runs, so a higher limit is unreachable.
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Per-user upload caps; images live in Postgres, so one user must not be able to fill it. */
export const MAX_USER_IMAGES = 200;
export const MAX_USER_IMAGE_BYTES = 100 * 1024 * 1024;

/** Accepts site-relative paths (our own uploads) and https urls; rejects everything else. */
export const imageUrlSchema = z
  .string()
  .max(2048)
  .refine(
    (u) =>
      (u.startsWith("/") && !u.startsWith("//")) ||
      /^https:\/\/[^\s]+$/.test(u),
    "รูปภาพไม่ถูกต้อง",
  );

/** Detects the real type from magic bytes so a spoofed Content-Type can't smuggle HTML/SVG in. */
export function sniffImageType(
  b: Uint8Array,
): (typeof IMAGE_TYPES)[number] | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38)
    return "image/gif";
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp";
  return null;
}
