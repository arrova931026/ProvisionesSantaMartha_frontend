/// <reference lib="webworker" />

import type { IneFrameAnalysis, IneScannerPoint } from '../models/ine-scan.model';
import { createPerspectiveMap } from './ine-perspective';

interface ScanRequest {
  id: number;
  task: 'analyze' | 'rectify' | 'rotate';
  buffer: ArrayBuffer;
  corners?: IneScannerPoint[];
  rotation?: number;
}

interface LoadedImage {
  bitmap: ImageBitmap;
  imageData: ImageData | null;
}

addEventListener('message', (event: MessageEvent<ScanRequest>) => {
  void handle(event.data);
});

async function handle(request: ScanRequest): Promise<void> {
  try {
    if (request.task === 'rotate') {
      const image = await rotate(request.buffer, request.rotation ?? 90);
      postMessage({ id: request.id, image }, [image]);
      return;
    }
    const loaded = await loadImage(request.buffer, request.task === 'analyze' ? 1500 : 2400);
    try {
      if (request.task === 'analyze') {
        if (!loaded.imageData) throw new Error('No se pudo analizar la imagen.');
        postMessage({ id: request.id, analysis: analyze(loaded.imageData) });
        return;
      }
      const result = await crop(loaded, request.corners ?? []);
      postMessage({ id: request.id, image: result }, [result]);
    } finally {
      loaded.bitmap.close();
    }
  } catch {
    const error = request.task === 'analyze'
      ? 'No se pudo leer la imagen. Selecciona una fotografía JPG o PNG.'
      : 'No se pudo recortar la imagen seleccionada.';
    postMessage({ id: request.id, error });
  }
}

async function rotate(buffer: ArrayBuffer, degrees: number): Promise<ArrayBuffer> {
  const bitmap = await createImageBitmap(new Blob([buffer]));
  const quarterTurn = Math.abs(degrees % 180) === 90;
  const canvas = new OffscreenCanvas(quarterTurn ? bitmap.height : bitmap.width,
    quarterTurn ? bitmap.width : bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    throw new Error('No hay contexto de canvas disponible.');
  }
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(degrees * Math.PI / 180);
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  return (await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 })).arrayBuffer());
}

async function loadImage(buffer: ArrayBuffer, maxImageDataDimension: number): Promise<LoadedImage> {
  const bitmap = await createImageBitmap(new Blob([buffer]));
  if (!maxImageDataDimension) return { bitmap, imageData: null };
  const scale = Math.min(1, maxImageDataDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error('No hay contexto de canvas disponible.');
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { bitmap, imageData: context.getImageData(0, 0, canvas.width, canvas.height) };
}

function analyze(imageData: ImageData): IneFrameAnalysis {
  const width = imageData.width;
  const height = imageData.height;
  const quality = inspectPixels(imageData);
  return {
    corners: defaultCorners(width, height), detected: false, aspectRatio: 0,
    sharpness: quality.sharpness, brightness: quality.brightness,
    centered: false, sizeValid: false, perspectiveValid: false, ready: false,
    hint: quality.hint || 'Alinea la credencial dentro de la guía; podrás ajustar el recorte después de capturar.'
  };
}

function defaultCorners(width: number, height: number): IneScannerPoint[] {
  const cardWidth = Math.min(0.82, (height * 0.48 * 1.586) / width);
  const cardHeight = cardWidth * width / (height * 1.586);
  const left = (1 - cardWidth) / 2;
  const top = (1 - cardHeight) / 2;
  return [{ x: left, y: top }, { x: left + cardWidth, y: top },
    { x: left + cardWidth, y: top + cardHeight }, { x: left, y: top + cardHeight }];
}

function inspectPixels(imageData: ImageData): { brightness: number; sharpness: number; hint: string } {
  const { data, width, height } = imageData;
  const step = Math.max(2, Math.floor(Math.min(width, height) / 240));
  let brightnessSum = 0;
  let brightnessSquared = 0;
  let gradientSum = 0;
  let samples = 0;
  for (let y = step; y < height - step; y += step) {
    for (let x = step; x < width - step; x += step) {
      const index = (y * width + x) * 4;
      const left = ((y * width + x - step) * 4);
      const right = ((y * width + x + step) * 4);
      const up = (((y - step) * width + x) * 4);
      const down = (((y + step) * width + x) * 4);
      const current = gray(data, index);
      const value = gray(data, left) + gray(data, right) + gray(data, up) + gray(data, down) - 4 * current;
      brightnessSum += current;
      brightnessSquared += current * current;
      gradientSum += value * value;
      samples++;
    }
  }
  const brightness = samples ? brightnessSum / samples : 0;
  const variance = samples ? brightnessSquared / samples - brightness * brightness : 0;
  const sharpness = samples ? gradientSum / samples : 0;
  const hint = brightness < 38 || brightness > 224 || variance < 180
    ? 'Mejora la iluminación y evita el reflejo.'
    : sharpness < 16 ? 'Acerca la credencial y mantén la cámara quieta para enfocar.' : '';
  return { brightness, sharpness, hint };
}

function gray(data: Uint8ClampedArray, index: number): number {
  return 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
}

async function crop(loaded: LoadedImage, corners: IneScannerPoint[]): Promise<ArrayBuffer> {
  if (!loaded.imageData) throw new Error('No se pudo leer la imagen para recortarla.');
  const mapToSource = createPerspectiveMap(corners);
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const width = Math.max(
    Math.hypot((topRight.x - topLeft.x) * loaded.imageData.width, (topRight.y - topLeft.y) * loaded.imageData.height),
    Math.hypot((bottomRight.x - bottomLeft.x) * loaded.imageData.width, (bottomRight.y - bottomLeft.y) * loaded.imageData.height)
  );
  const height = Math.max(
    Math.hypot((bottomLeft.x - topLeft.x) * loaded.imageData.width, (bottomLeft.y - topLeft.y) * loaded.imageData.height),
    Math.hypot((bottomRight.x - topRight.x) * loaded.imageData.width, (bottomRight.y - topRight.y) * loaded.imageData.height)
  );
  if (width < 2 || height < 2) throw new Error('El recorte es demasiado pequeño.');
  const naturalWidth = Math.max(1, Math.round(width));
  const naturalHeight = Math.max(1, Math.round(height));
  const scale = Math.min(2400 / Math.max(naturalWidth, naturalHeight), Math.max(1, 1280 / naturalWidth));
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));
  const source = loaded.imageData;
  const output = new Uint8ClampedArray(targetWidth * targetHeight * 4);

  for (let y = 0; y < targetHeight; y++) {
    const v = y / Math.max(1, targetHeight - 1);
    for (let x = 0; x < targetWidth; x++) {
      const u = x / Math.max(1, targetWidth - 1);
      const point = mapToSource(u, v);
      const sourceX = Math.max(0, Math.min(source.width - 1, point.x * (source.width - 1)));
      const sourceY = Math.max(0, Math.min(source.height - 1, point.y * (source.height - 1)));
      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      const right = Math.min(source.width - 1, left + 1);
      const bottom = Math.min(source.height - 1, top + 1);
      const xRatio = sourceX - left;
      const yRatio = sourceY - top;
      const outputIndex = (y * targetWidth + x) * 4;
      const topLeftIndex = (top * source.width + left) * 4;
      const topRightIndex = (top * source.width + right) * 4;
      const bottomLeftIndex = (bottom * source.width + left) * 4;
      const bottomRightIndex = (bottom * source.width + right) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const topValue = source.data[topLeftIndex + channel] * (1 - xRatio) + source.data[topRightIndex + channel] * xRatio;
        const bottomValue = source.data[bottomLeftIndex + channel] * (1 - xRatio) + source.data[bottomRightIndex + channel] * xRatio;
        output[outputIndex + channel] = topValue * (1 - yRatio) + bottomValue * yRatio;
      }
    }
  }

  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No hay contexto de canvas disponible.');
  context.putImageData(new ImageData(output, targetWidth, targetHeight), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
  return blob.arrayBuffer();
}