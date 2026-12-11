import { fitWithin, MAX_IMAGE_BYTES, uploadProblem } from '@shared/pageImages';

/** A page screenshot ready to send to /api/extract (ADR-0010). */
export interface PageScreenshot {
  id: string;
  name: string;
  /** JPEG, at most MAX_IMAGE_SIDE on its longest side. Also usable as the thumbnail. */
  blob: Blob;
  dataUrl: string;
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

let counter = 0;

/**
 * Check an uploaded or pasted image, downscale it to what the model reads, and re-encode it as
 * JPEG (which also drops any embedded metadata). Throws an Error with a plain-words message.
 */
export async function prepareScreenshot(file: Blob, name = 'Pasted screenshot'): Promise<PageScreenshot> {
  const problem = uploadProblem({ type: file.type, size: file.size, name });
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`"${name}" could not be opened as an image.`);
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot process images.');
  ctx.fillStyle = '#ffffff'; // transparent PNG areas would turn black in a JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await toBlob(canvas, quality);
    if (blob && blob.size <= MAX_IMAGE_BYTES) {
      counter += 1;
      return { id: `shot-${Date.now()}-${counter}`, name, blob, dataUrl: await toDataUrl(blob) };
    }
  }
  throw new Error(`"${name}" is too detailed to send. Crop it to the part of the page that describes the resource.`);
}
