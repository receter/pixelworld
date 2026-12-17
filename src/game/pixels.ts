// Tiles travel as base64 RGBA and live in the browser as pixel arrays plus a
// small canvas, which the renderer scales up without smoothing.

export function decodePixels(base64: string): Uint8ClampedArray<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8ClampedArray(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodePixels(pixels: Uint8ClampedArray): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < pixels.length; i += chunk) {
    binary += String.fromCharCode(...pixels.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function blankPixels(
  size: number,
  color: Rgba = [0, 0, 0, 255],
): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(color, i);
  return pixels;
}

export function pixelsToCanvas(
  pixels: Uint8ClampedArray<ArrayBuffer>,
  size: number,
  canvas: HTMLCanvasElement = document.createElement("canvas"),
): HTMLCanvasElement {
  canvas.width = size;
  canvas.height = size;
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, size), 0, 0);
  return canvas;
}

export type Rgb = [number, number, number];
/** Alpha goes from 0 to 255 too. */
export type Rgba = [...Rgb, number];

export const TRANSPARENT: Rgba = [0, 0, 0, 0];

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb | Rgba): string {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}
