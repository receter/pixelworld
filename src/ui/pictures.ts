import type { Picture } from "../game/paint.ts";

// Pictures of any size, as they are copied, pasted and scaled.

export function pictureToCanvas({ pixels, width, height }: Picture) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext("2d")!
    .putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
}

function canvasToPicture(canvas: HTMLCanvasElement): Picture {
  const { width, height } = canvas;
  const data = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  return { pixels: data.data, width, height };
}

export async function readImage(file: Blob): Promise<Picture> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvasToPicture(canvas);
}

/** The size of a picture at a scale, at least one pixel. */
export function scaledSize({ width, height }: Picture, scale: number) {
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Scaling up keeps the pixels' hard edges, scaling down is smooth. */
export function scalePicture(picture: Picture, scale: number): Picture {
  const { width, height } = scaledSize(picture, scale);
  if (width === picture.width && height === picture.height) return picture;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(pictureToCanvas(picture), 0, 0, width, height);
  return canvasToPicture(canvas);
}

/**
 * Whether two pictures are the same but for small differences, as the
 * clipboard makes them in partly transparent pixels.
 */
export function looksSame(a: Picture, b: Picture) {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.pixels.length; i += 4) {
    if (Math.abs(a.pixels[i + 3] - b.pixels[i + 3]) > 2) return false;
    if (a.pixels[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) {
      if (Math.abs(a.pixels[i + c] - b.pixels[i + c]) > 3) return false;
    }
  }
  return true;
}
