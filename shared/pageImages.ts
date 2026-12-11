/**
 * Page screenshots a submitter uploads when the app can't read a page (ADR-0010). The browser
 * downscales and re-encodes each image before sending it; the API checks the result again. The
 * images go only to the model for this one draft: they are never stored in the catalog, unless the
 * submitter picks one as the thumbnail.
 */

/** Screenshots per draft. */
export const MAX_PAGE_IMAGES = 4;
/** Largest file the browser accepts before downscaling it. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
/** Largest image sent to the API, after downscaling and re-encoding. */
export const MAX_IMAGE_BYTES = 1_500_000;
/** The model fits images within 2048 x 2048, so larger images only cost upload time. */
export const MAX_IMAGE_SIDE = 2048;
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AcceptedImageType = (typeof ACCEPTED_IMAGE_TYPES)[number];

export function isAcceptedImageType(type: string): type is AcceptedImageType {
  return (ACCEPTED_IMAGE_TYPES as readonly string[]).includes(type.toLowerCase());
}

/** Why an uploaded file can't be used, in plain words; null when it can. */
export function uploadProblem(file: { type: string; size: number; name?: string }): string | null {
  const name = file.name ? `"${file.name}"` : 'That file';
  if (!isAcceptedImageType(file.type)) return `${name} isn't a PNG, JPG or WebP image.`;
  if (file.size > MAX_UPLOAD_BYTES) return `${name} is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;
  return null;
}

/** Size that fits within `max` on both sides, keeping the aspect ratio and never enlarging. */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

const SIGNATURES: Record<AcceptedImageType, (b: Uint8Array) => boolean> = {
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP',
};

function decodeHead(b64: string): Uint8Array {
  const bin = atob(b64.slice(0, 16));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Bytes encoded by a base64 string. */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** A base64 data URL of a PNG, JPEG or WebP image within the size cap, whose bytes match its type. */
export function isValidImageDataUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_BYTES * 1.4) return false;
  const m = DATA_URL.exec(value);
  if (!m || m[2].length < 16 || base64Bytes(m[2]) > MAX_IMAGE_BYTES) return false;
  try {
    return SIGNATURES[m[1] as AcceptedImageType](decodeHead(m[2]));
  } catch {
    return false;
  }
}

/**
 * The API's check of `pageImages`: absent or empty is no images; otherwise up to MAX_PAGE_IMAGES
 * valid image data URLs, or an error message for a 400.
 */
export function cleanPageImages(value: unknown): { images: string[]; error: string | null } {
  if (value == null || (Array.isArray(value) && value.length === 0)) return { images: [], error: null };
  if (!Array.isArray(value)) return { images: [], error: 'pageImages must be a list of images.' };
  if (value.length > MAX_PAGE_IMAGES) return { images: [], error: `Upload at most ${MAX_PAGE_IMAGES} screenshots.` };
  if (!value.every(isValidImageDataUrl)) {
    return { images: [], error: `Each screenshot must be a PNG, JPG or WebP image under ${(MAX_IMAGE_BYTES / 1_000_000).toFixed(1)} MB.` };
  }
  return { images: value, error: null };
}
