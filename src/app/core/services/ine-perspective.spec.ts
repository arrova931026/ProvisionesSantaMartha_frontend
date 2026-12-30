import { describe, expect, it } from 'vitest';
import { createPerspectiveMap } from './ine-perspective';

describe('createPerspectiveMap', () => {
  it('maps a perspective quadrilateral to the four corners of the output', () => {
    const corners = [
      { x: 0.2, y: 0.1 },
      { x: 0.8, y: 0.2 },
      { x: 0.7, y: 0.9 },
      { x: 0.3, y: 0.8 }
    ];
    const map = createPerspectiveMap(corners);
    const outputCorners = [map(0, 0), map(1, 0), map(1, 1), map(0, 1)];

    outputCorners.forEach((point, index) => {
      expect(point.x).toBeCloseTo(corners[index].x);
      expect(point.y).toBeCloseTo(corners[index].y);
    });
  });

  it('rejects invalid corners', () => {
    expect(() => createPerspectiveMap([{ x: -0.1, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]))
      .toThrow('Las cuatro esquinas del recorte no son válidas.');
  });
});