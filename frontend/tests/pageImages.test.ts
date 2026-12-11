import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_BYTES, MAX_PAGE_IMAGES, MAX_UPLOAD_BYTES, cleanPageImages, fitWithin, isValidImageDataUrl, uploadProblem,
} from '@shared/pageImages';

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes, ...new Array(24).fill(0)));
const PNG = `data:image/png;base64,${b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])}`;
const JPEG = `data:image/jpeg;base64,${b64([0xff, 0xd8, 0xff, 0xe0])}`;
const WEBP = `data:image/webp;base64,${b64([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))))}`;

describe('page screenshot uploads', () => {
  it('downscales to the model limit, keeping the aspect ratio and never enlarging', () => {
    expect(fitWithin(4000, 1000)).toEqual({ width: 2048, height: 512 });
    expect(fitWithin(1080, 7000)).toEqual({ width: 316, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('explains unusable files in plain words', () => {
    expect(uploadProblem({ type: 'image/png', size: 1000, name: 'a.png' })).toBeNull();
    expect(uploadProblem({ type: 'image/gif', size: 1000, name: 'a.gif' })).toMatch(/"a.gif" isn't a PNG, JPG or WebP/);
    expect(uploadProblem({ type: 'image/jpeg', size: MAX_UPLOAD_BYTES + 1 })).toMatch(/larger than 15 MB/);
  });

  it('accepts PNG, JPEG and WebP data URLs whose bytes match their type', () => {
    expect(isValidImageDataUrl(PNG)).toBe(true);
    expect(isValidImageDataUrl(JPEG)).toBe(true);
    expect(isValidImageDataUrl(WEBP)).toBe(true);
  });

  it('rejects mismatched bytes, other types, remote URLs and oversized images', () => {
    expect(isValidImageDataUrl(PNG.replace('image/png', 'image/jpeg'))).toBe(false);
    expect(isValidImageDataUrl(PNG.replace('image/png', 'image/svg+xml'))).toBe(false);
    expect(isValidImageDataUrl('https://example.org/shot.png')).toBe(false);
    const big = `data:image/jpeg;base64,${b64([0xff, 0xd8, 0xff])}${'A'.repeat(Math.ceil((MAX_IMAGE_BYTES * 4) / 3))}`;
    expect(isValidImageDataUrl(big)).toBe(false);
  });

  it('checks the API request: none is fine, too many or bad images are a 400 message', () => {
    expect(cleanPageImages(undefined)).toEqual({ images: [], error: null });
    expect(cleanPageImages([])).toEqual({ images: [], error: null });
    expect(cleanPageImages([PNG, JPEG])).toEqual({ images: [PNG, JPEG], error: null });
    expect(cleanPageImages(PNG).error).toMatch(/list/);
    expect(cleanPageImages(new Array(MAX_PAGE_IMAGES + 1).fill(PNG)).error).toMatch(/at most 4/);
    expect(cleanPageImages([PNG, 'data:image/png;base64,AAAA']).error).toMatch(/PNG, JPG or WebP/);
  });
});
