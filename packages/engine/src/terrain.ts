import type { TerrainCell, GridPosition } from '@ps26248/schema';
import { TERRAIN_CONFIG } from '@ps26248/config';
import type { TerrainType } from '@ps26248/schema';

export const SIM_GRID_WIDTH = 60;
export const SIM_GRID_HEIGHT = 40;

/**
 * Terrain grid — pure data, no browser dependencies.
 * All cells are pre-computed at scenario load time.
 */
export class TerrainGrid {
  private readonly cells: Map<string, TerrainCell>;
  readonly width: number;
  readonly height: number;

  constructor(cells: TerrainCell[], width = SIM_GRID_WIDTH, height = SIM_GRID_HEIGHT) {
    this.width = width;
    this.height = height;
    this.cells = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
  }

  get(x: number, y: number): TerrainCell | undefined {
    return this.cells.get(`${x},${y}`);
  }

  getOrDefault(x: number, y: number): TerrainCell {
    return this.cells.get(`${x},${y}`) ?? this.makeDefault(x, y, 'OPEN');
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  private makeDefault(x: number, y: number, type: TerrainType): TerrainCell {
    const cfg = TERRAIN_CONFIG[type];
    return { x, y, type, ...cfg };
  }

  /** Line-of-sight check: Bresenham's line; returns whether LOS is clear.
   * Terrain with commMod < 0.5 counts as blocking.
   */
  hasLoS(from: GridPosition, to: GridPosition): boolean {
    const points = this.bresenham(from.x, from.y, to.x, to.y);
    for (const [x, y] of points.slice(1, -1)) {
      const cell = this.getOrDefault(x!, y!);
      if (cell.commMod < 0.5) return false; // FOREST/URBAN blocks LOS
    }
    return true;
  }

  /** Terrain masking factor (0 = open, 1 = fully masked) */
  terrainMaskingFactor(from: GridPosition, to: GridPosition): number {
    const points = this.bresenham(from.x, from.y, to.x, to.y);
    let blockFactor = 0;
    for (const [x, y] of points.slice(1, -1)) {
      const cell = this.getOrDefault(x!, y!);
      blockFactor += 1 - cell.commMod;
    }
    return Math.min(1, blockFactor / Math.max(1, points.length - 2));
  }

  /** Movement cost from A to B (grid steps) */
  movementCost(from: GridPosition, to: GridPosition): number {
    const dx = Math.abs(to.x - from.x);
    const dy = Math.abs(to.y - from.y);
    const steps = dx + dy;
    const dest = this.getOrDefault(to.x, to.y);
    return steps / dest.movementMod;
  }

  private bresenham(x0: number, y0: number, x1: number, y1: number): [number, number][] {
    const points: [number, number][] = [];
    let dx = Math.abs(x1 - x0);
    let dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let cx = x0, cy = y0;
    while (true) {
      points.push([cx, cy]);
      if (cx === x1 && cy === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; cx += sx; }
      if (e2 < dx) { err += dx; cy += sy; }
    }
    return points;
  }

  /** Euclidean distance in grid units */
  static distance(a: GridPosition, b: GridPosition): number {
    return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
  }

  /** Serialize to array */
  toArray(): TerrainCell[] {
    return Array.from(this.cells.values());
  }
}

/**
 * Generate a default terrain grid (mostly OPEN with some features).
 * Used for quick-start scenarios.
 */
export function generateDefaultTerrain(
  width = SIM_GRID_WIDTH,
  height = SIM_GRID_HEIGHT,
): TerrainCell[] {
  const cells: TerrainCell[] = [];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let type: TerrainType = 'OPEN';
      // Add some terrain features at fixed positions (deterministic, no RNG)
      if (x >= 20 && x <= 30 && y >= 10 && y <= 20) type = 'FOREST';
      else if (x >= 40 && x <= 50 && y >= 5 && y <= 15) type = 'HILLS';
      else if (x >= 10 && x <= 20 && y >= 25 && y <= 35) type = 'URBAN';
      else if (y === 20 && x >= 0 && x <= 59) type = 'ROAD';
      else if (x >= 50 && x <= 59 && y >= 20 && y <= 35) type = 'WATER';
      const cfg = TERRAIN_CONFIG[type];
      cells.push({ x, y, type, ...cfg });
    }
  }
  return cells;
}
