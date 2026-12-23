/// <reference lib="webworker" />

import type { IneFrameAnalysis, IneScannerPoint } from '../models/ine-scan.model';

interface ScanRequest {
  id: number;
  task: 'analyze' | 'rectify' | 'rotate';
  buffer: ArrayBuffer;
  corners?: IneScannerPoint[];
  rotation?: number;
}

interface LoadedImage {
  bitmap: ImageBitmap;
  canvas: OffscreenCanvas;
  imageData: ImageData;
}

let cvPromise: Promise<any> | null = null;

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
    const loaded = await loadImage(request.buffer, request.task === 'analyze');
    try {
      if (request.task === 'analyze') {
        let cv: any = null;
        try {
          cv = await loadOpenCv();
        } catch {
          cv = null;
        }
        postMessage({ id: request.id, analysis: analyze(loaded.imageData, cv) });
        return;
      }
      let result: ArrayBuffer;
      try {
        const cv = await loadOpenCv();
        result = await rectify(cv, loaded, request.corners ?? []);
      } catch {
        result = await cropFallback(loaded, request.corners ?? []);
      }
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

function loadOpenCv(): Promise<any> {
  if (!cvPromise) {
    cvPromise = new Promise((resolve, reject) => {
      try {
        importScripts('/vendor/opencv/opencv.js');
        const cv = (self as any).cv;
        if (!cv) throw new Error('OpenCV.js no expuso el módulo esperado.');
        if (cv.Mat) {
          resolve(cv);
          return;
        }
        const timeout = setTimeout(() => reject(new Error('OpenCV.js no terminó de inicializar.')), 8000);
        const initialized = cv.onRuntimeInitialized;
        cv.onRuntimeInitialized = () => {
          clearTimeout(timeout);
          initialized?.();
          resolve(cv);
        };
      } catch (error) {
        reject(error);
      }
    });
  }
  return cvPromise;
}

async function loadImage(buffer: ArrayBuffer, downsample: boolean): Promise<LoadedImage> {
  const bitmap = await createImageBitmap(new Blob([buffer]));
  const scale = downsample ? Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height)) : 1;
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error('No hay contexto de canvas disponible.');
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { bitmap, canvas, imageData: context.getImageData(0, 0, canvas.width, canvas.height) };
}

function analyze(imageData: ImageData, cv?: any): IneFrameAnalysis {
  const width = imageData.width;
  const height = imageData.height;
  const quality = inspectPixels(imageData);
  let corners: IneScannerPoint[] | null = null;
  if (cv) {
    try {
      corners = detectCorners(cv, imageData);
    } catch {
      corners = null;
    }
  }
  if (!corners) {
    return {
      corners: defaultCorners(width, height), detected: false, aspectRatio: 0,
      sharpness: quality.sharpness, brightness: quality.brightness,
      centered: false, sizeValid: false, perspectiveValid: false, ready: false,
      hint: quality.hint || 'Ajusta manualmente las cuatro esquinas de la credencial.'
    };
  }

  const directedRatio = landscapeRatio(corners, width, height);
  const ratio = directedRatio >= 1 ? directedRatio : 1 / directedRatio;
  const horizontal = directedRatio >= 1;
  const cardArea = polygonArea(corners);
  const centerX = corners.reduce((sum, point) => sum + point.x, 0) / 4;
  const centerY = corners.reduce((sum, point) => sum + point.y, 0) / 4;
  const centered = Math.abs(centerX - 0.5) <= 0.13 && Math.abs(centerY - 0.5) <= 0.18;
  const guideWidth = 0.86;
  const guideHeight = Math.min(1, guideWidth * width / (height * 1.586));
  const guideTop = (1 - guideHeight) / 2;
  const insideGuide = corners.every(point =>
    point.x >= 0.07 && point.x <= 0.93 && point.y >= guideTop && point.y <= guideTop + guideHeight);
  const sizeValid = cardArea >= 0.14 && cardArea <= guideWidth * guideHeight && insideGuide;
  const perspectiveValid = angleQuality(corners) < 0.38;
  const ratioValid = ratio >= 1.30 && ratio <= 1.90;
  const ready = quality.hint === '' && horizontal && centered && sizeValid && perspectiveValid && ratioValid;
  let hint = quality.hint;
  if (!hint && !horizontal) hint = 'Gira la credencial a posición horizontal.';
  else if (!hint && !sizeValid) {
    if (cardArea < 0.14) hint = 'Acerca la credencial.';
    else if (cardArea > guideWidth * guideHeight) hint = 'Aleja un poco la cámara para encajar toda la credencial en el marco.';
    else hint = 'Centra toda la credencial dentro del marco.';
  }
  else if (!hint && !centered) hint = 'Centra la credencial dentro del marco.';
  else if (!hint && !perspectiveValid) hint = 'Endereza la credencial para reducir la perspectiva.';
  else if (!hint && !ratioValid) hint = 'Ajusta el encuadre para mostrar los cuatro bordes.';
  else if (!hint) hint = 'Encuadre correcto. Puedes continuar.';
  return { corners, detected: true, aspectRatio: ratio, sharpness: quality.sharpness,
    brightness: quality.brightness, centered, sizeValid, perspectiveValid, ready, hint };
}

function detectCorners(cv: any, imageData: ImageData): IneScannerPoint[] | null {
  const source = cv.matFromImageData(imageData);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  let best: IneScannerPoint[] | null = null;
  let bestScore = 0;
  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 45, 135);
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
    try {
      cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel);
    } finally {
      kernel.delete();
    }
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let index = 0; index < contours.size(); index++) {
      const contour = contours.get(index);
      const perimeter = cv.arcLength(contour, true);
      const approx = new cv.Mat();
      try {
        cv.approxPolyDP(contour, approx, 0.02 * perimeter, true);
        if (approx.rows !== 4 || !cv.isContourConvex(approx)) continue;
        const area = Math.abs(cv.contourArea(approx));
        const areaRatio = area / (imageData.width * imageData.height);
        if (areaRatio < 0.08 || areaRatio > 0.95) continue;
        const points = orderCorners(approx.data32S, imageData.width, imageData.height);
        const ratio = aspectRatio(points, imageData.width, imageData.height);
        const ratioScore = 1 - Math.min(1, Math.abs(ratio - 1.586) / 1.586);
        const score = areaRatio * ratioScore;
        if (score > bestScore) {
          best = points;
          bestScore = score;
        }
      } finally {
        approx.delete();
        contour.delete();
      }
    }
    return best;
  } finally {
    source.delete(); gray.delete(); blurred.delete(); edges.delete(); contours.delete(); hierarchy.delete();
  }
}

function orderCorners(data: Int32Array, width: number, height: number): IneScannerPoint[] {
  const points = Array.from({ length: 4 }, (_, index) => ({
    x: data[index * 2] / width,
    y: data[index * 2 + 1] / height
  }));
  const bySum = [...points].sort((a, b) => a.x + a.y - b.x - b.y);
  const topLeft = bySum[0];
  const bottomRight = bySum[3];
  const byDifference = [...points].sort((a, b) => a.x - a.y - (b.x - b.y));
  const topRight = byDifference[3];
  const bottomLeft = byDifference[0];
  return [topLeft, topRight, bottomRight, bottomLeft];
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

function aspectRatio(corners: IneScannerPoint[], imageWidth = 1, imageHeight = 1): number {
  const ratio = landscapeRatio(corners, imageWidth, imageHeight);
  return ratio >= 1 ? ratio : 1 / ratio;
}

function landscapeRatio(corners: IneScannerPoint[], imageWidth = 1, imageHeight = 1): number {
  const pointDistance = (a: IneScannerPoint, b: IneScannerPoint) =>
    Math.hypot((a.x - b.x) * imageWidth, (a.y - b.y) * imageHeight);
  const width = (pointDistance(corners[0], corners[1]) + pointDistance(corners[3], corners[2])) / 2;
  const height = (pointDistance(corners[0], corners[3]) + pointDistance(corners[1], corners[2])) / 2;
  return width / height;
}

function angleQuality(corners: IneScannerPoint[]): number {
  const values = corners.map((current, index) => {
    const previous = corners[(index + 3) % 4];
    const next = corners[(index + 1) % 4];
    const ax = previous.x - current.x;
    const ay = previous.y - current.y;
    const bx = next.x - current.x;
    const by = next.y - current.y;
    return Math.abs((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)));
  });
  return Math.max(...values);
}

function polygonArea(points: IneScannerPoint[]): number {
  return Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2);
}

function distance(a: IneScannerPoint, b: IneScannerPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

async function cropFallback(loaded: LoadedImage, corners: IneScannerPoint[]): Promise<ArrayBuffer> {
  if (corners.length !== 4) throw new Error('Se requieren cuatro esquinas.');
  const left = Math.max(0, Math.min(...corners.map(point => point.x)) * loaded.bitmap.width);
  const right = Math.min(loaded.bitmap.width, Math.max(...corners.map(point => point.x)) * loaded.bitmap.width);
  const top = Math.max(0, Math.min(...corners.map(point => point.y)) * loaded.bitmap.height);
  const bottom = Math.min(loaded.bitmap.height, Math.max(...corners.map(point => point.y)) * loaded.bitmap.height);
  const width = Math.max(1, Math.round(right - left));
  const height = Math.max(1, Math.round(bottom - top));
  const targetWidth = Math.min(2400, Math.max(width, 1280));
  const targetHeight = Math.max(1, Math.round(height * targetWidth / width));
  const canvas = new OffscreenCanvas(targetWidth, targetHeight);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No hay contexto de canvas disponible.');
  context.drawImage(loaded.bitmap, left, top, width, height, 0, 0, targetWidth, targetHeight);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
  return blob.arrayBuffer();
}

async function rectify(cv: any, loaded: LoadedImage, corners: IneScannerPoint[]): Promise<ArrayBuffer> {
  if (corners.length !== 4) throw new Error('Se requieren cuatro esquinas.');
  const sourceCanvas = new OffscreenCanvas(loaded.bitmap.width, loaded.bitmap.height);
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) throw new Error('No hay contexto de canvas disponible.');
  sourceContext.drawImage(loaded.bitmap, 0, 0);
  const source = cv.matFromImageData(sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height));
  const destination = new cv.Mat();
  let transform: any;
  try {
    const scaleX = loaded.bitmap.width / loaded.canvas.width;
    const scaleY = loaded.bitmap.height / loaded.canvas.height;
    let ordered = corners.map(point => ({
      x: Math.max(0, Math.min(1, point.x)) * loaded.canvas.width,
      y: Math.max(0, Math.min(1, point.y)) * loaded.canvas.height
    }));
    if (landscapeRatio(ordered) < 1) ordered = [ordered[1], ordered[2], ordered[3], ordered[0]];
    const targetWidth = Math.max(1280, Math.min(2400,
      Math.round(Math.max(distance(ordered[0], ordered[1]), distance(ordered[3], ordered[2])) * scaleX)));
    const targetHeight = Math.round(targetWidth / 1.586);
    const srcPoints = cv.matFromArray(4, 1, cv.CV_32FC2, ordered.flatMap(point => [point.x * scaleX, point.y * scaleY]));
    const dstPoints = cv.matFromArray(4, 1, cv.CV_32FC2,
      [0, 0, targetWidth, 0, targetWidth, targetHeight, 0, targetHeight]);
    transform = cv.getPerspectiveTransform(srcPoints, dstPoints);
    cv.warpPerspective(source, destination, transform, new cv.Size(targetWidth, targetHeight),
      cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    const output = new OffscreenCanvas(targetWidth, targetHeight);
    const context = output.getContext('2d');
    if (!context) throw new Error('No hay contexto de canvas disponible.');
    context.putImageData(new ImageData(new Uint8ClampedArray(destination.data), targetWidth, targetHeight), 0, 0);
    const blob = await output.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
    return await blob.arrayBuffer();
  } finally {
    source.delete(); destination.delete();
    transform?.delete();
  }
}