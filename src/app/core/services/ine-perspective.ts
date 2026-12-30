import type { IneScannerPoint } from '../models/ine-scan.model';

export function createPerspectiveMap(corners: IneScannerPoint[]): (u: number, v: number) => IneScannerPoint {
  if (corners.length !== 4 || corners.some(point =>
    !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
    point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1
  )) {
    throw new Error('Las cuatro esquinas del recorte no son válidas.');
  }

  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const dx1 = topRight.x - bottomRight.x;
  const dx2 = bottomLeft.x - bottomRight.x;
  const dx3 = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
  const dy1 = topRight.y - bottomRight.y;
  const dy2 = bottomLeft.y - bottomRight.y;
  const dy3 = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;
  const denominator = dx1 * dy2 - dx2 * dy1;

  let g = 0;
  let h = 0;
  if (Math.abs(dx3) + Math.abs(dy3) > 1e-8) {
    if (Math.abs(denominator) < 1e-8) throw new Error('El recorte tiene una forma inválida.');
    g = (dx3 * dy2 - dx2 * dy3) / denominator;
    h = (dx1 * dy3 - dx3 * dy1) / denominator;
  }

  const a = topRight.x - topLeft.x + g * topRight.x;
  const b = bottomLeft.x - topLeft.x + h * bottomLeft.x;
  const c = topLeft.x;
  const d = topRight.y - topLeft.y + g * topRight.y;
  const e = bottomLeft.y - topLeft.y + h * bottomLeft.y;
  const f = topLeft.y;

  return (u, v) => {
    const divisor = g * u + h * v + 1;
    if (Math.abs(divisor) < 1e-8) throw new Error('El recorte tiene una forma inválida.');
    return {
      x: (a * u + b * v + c) / divisor,
      y: (d * u + e * v + f) / divisor
    };
  };
}