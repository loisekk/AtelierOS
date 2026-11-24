/** ── Pixel-Art Wooden Door Asset Library, State Manager & Circulation Graph ──
 *  Builds reusable integer pixel-art wooden doors (arched single, arched double
 *  entrance, and vertical corridor side portals) with open & closed states,
 *  doorframes, lintels, hinges, brass handles, thresholds, collision bounds,
 *  and BFS logical circulation verification across all 10 rooms. */

import { P2 } from './palette';
import { DOOR_DEFS_2D, computePlanGeometry } from './planGeometry';
import type { DoorDef, RoomZone } from './planGeometry';

export type DoorSpriteKey =
  | 'door_single_closed'
  | 'door_single_open'
  | 'door_double_closed'
  | 'door_double_open'
  | 'door_side_closed'
  | 'door_side_open';

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class PixelDoorBuffer {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  set(x: number, y: number, rgb: RGB, a = 255): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return;
    const i = (iy * this.w + ix) * 4;
    this.data[i] = rgb[0];
    this.data[i + 1] = rgb[1];
    this.data[i + 2] = rgb[2];
    this.data[i + 3] = a;
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: RGB, a = 255): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        this.set(xx, yy, rgb, a);
      }
    }
  }

  toCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const img = ctx.createImageData(this.w, this.h);
    img.data.set(this.data);
    ctx.putImageData(img, 0, 0);
    return c;
  }
}

function renderArchedWoodDoor(doubleLeaf: boolean, isOpen: boolean): HTMLCanvasElement {
  const W = doubleLeaf ? 42 : 36;
  const H = doubleLeaf ? 30 : 28;
  const buf = new PixelDoorBuffer(W, H);

  const line = hexToRgb(P2.doors.frameLine);
  const archStone = hexToRgb(P2.doors.archStone);
  const archLight = hexToRgb(P2.doors.archStoneLight);
  const woodDark = hexToRgb(P2.doors.woodDark);
  const woodShadow = hexToRgb(P2.doors.woodShadow);
  const woodMid = hexToRgb(P2.doors.woodMid);
  const woodLight = hexToRgb(P2.doors.woodLight);
  const woodHi = hexToRgb(P2.doors.woodHighlight);
  const iron = hexToRgb(P2.doors.iron);
  const brass = hexToRgb(P2.doors.brass);
  const sill = hexToRgb(P2.walls.threshold);
  const sillDark = hexToRgb(P2.walls.thresholdDark);

  const cx = (W - 1) / 2;
  const jambL = 4;
  const jambR = W - 5;
  const innerL = 7;
  const innerR = W - 8;
  const archApexY = 3;
  const springY = 12;
  const bottomY = H - 3;

  // Threshold sill apron beneath door
  buf.fillRect(jambL - 1, bottomY + 1, jambR - jambL + 3, 2, sillDark);
  buf.fillRect(jambL, bottomY, jambR - jambL + 1, 2, sill);

  // Draw stone arch ring + vertical jambs
  const archRx = (jambR - jambL) / 2;
  const archRy = springY - archApexY;
  for (let y = 1; y < bottomY; y++) {
    for (let x = 1; x < W - 1; x++) {
      let insideOuter: boolean;
      let insideInner: boolean;
      if (y >= springY) {
        insideOuter = x >= jambL && x <= jambR;
        insideInner = x >= innerL && x <= innerR;
      } else {
        const ny = (springY - y) / archRy;
        const nxo = Math.abs(x - cx) / archRx;
        const nxi = Math.abs(x - cx) / ((innerR - innerL) / 2);
        insideOuter = nxo * nxo + ny * ny <= 1.05;
        insideInner = nxi * nxi + ny * ny <= 0.94;
      }

      if (!insideOuter) continue;

      // Stone frame + bevel + black outline
      if (!insideInner) {
        const isTopBorder = y <= springY && Math.abs((x - cx) / archRx) ** 2 + ((springY - y) / archRy) ** 2 > 0.78;
        const isEdge = x === jambL || x === jambR || isTopBorder;
        if (isEdge) {
          buf.set(x, y, line);
        } else if (x === jambL + 1 || (y < springY && Math.abs(x - cx) < archRx - 1)) {
          buf.set(x, y, y % 3 === 0 ? archStone : archLight);
        } else {
          buf.set(x, y, archStone);
        }
        continue;
      }

      // Inside doorway opening
      if (isOpen) {
        // Clear open walk passage with warm stone floor & swung door slab at jamb
        const inSwungLeft = x >= innerL && x <= innerL + 2 && y >= springY - 2;
        const inSwungRight = doubleLeaf && x <= innerR && x >= innerR - 2 && y >= springY - 2;
        if (inSwungLeft || inSwungRight) {
          buf.set(x, y, woodMid);
        } else if (y === bottomY - 1 || y === bottomY) {
          buf.set(x, y, sill);
        } else {
          buf.set(x, y, hexToRgb('#543E32'), 185);
        }
        continue;
      }

      // Closed wooden door leaf planks
      const midSeam = Math.abs(x - cx) < 0.75;
      const isLeftJamb = x === innerL;
      const isRightJamb = x === innerR;
      const isTopRecess =
        y < springY &&
        Math.abs(x - cx) ** 2 / (((innerR - innerL) / 2) ** 2) + ((springY - y) / archRy) ** 2 > 0.76;

      if (isLeftJamb || isRightJamb || isTopRecess || midSeam || y === bottomY - 1) {
        buf.set(x, y, woodDark);
      } else {
        const plankIdx = Math.floor((x - innerL) / 4);
        const plankEdge = (x - innerL) % 4 === 0;
        if (plankEdge) {
          buf.set(x, y, woodShadow);
        } else {
          const isInsetPanel =
            (y >= springY - 1 && y <= springY + 4 && !midSeam && Math.abs(x - cx) > 2.2) ||
            (y >= bottomY - 6 && y <= bottomY - 3 && Math.abs(x - cx) > 2.2);
          if (plankIdx % 2 === 0) {
            buf.set(x, y, isInsetPanel ? woodShadow : woodLight);
          } else {
            buf.set(x, y, isInsetPanel ? woodShadow : woodMid);
          }
          // Upper plank sunlight edge
          if (y === springY - 2 || x === innerL + 1) {
            buf.set(x, y, woodHi);
          }
        }
      }
    }
  }

  if (!isOpen) {
    // Horizontal iron strap hinge bar + rivets across middle
    const strapY = Math.round((springY + bottomY) * 0.56);
    buf.fillRect(innerL + 1, strapY, innerR - innerL - 1, 2, iron);
    // Side iron hinges
    buf.fillRect(innerL, springY + 2, 2, 2, iron);
    buf.fillRect(innerL, bottomY - 5, 2, 2, iron);
    if (doubleLeaf) {
      buf.fillRect(innerR - 1, springY + 2, 2, 2, iron);
      buf.fillRect(innerR - 1, bottomY - 5, 2, 2, iron);
    }

    // Center brass latch / twin ring handles
    const midX = Math.floor(cx);
    if (doubleLeaf) {
      buf.fillRect(midX - 2, strapY - 1, 2, 3, brass);
      buf.fillRect(midX + 1, strapY - 1, 2, 3, brass);
    } else {
      buf.fillRect(midX - 1, strapY - 1, 3, 3, brass);
    }
  }

  return buf.toCanvas();
}

function renderSidePortalDoor(isOpen: boolean): HTMLCanvasElement {
  const W = 12;
  const H = 28;
  const buf = new PixelDoorBuffer(W, H);
  const frame = hexToRgb(P2.walls.line);
  const sill = hexToRgb(P2.walls.threshold);
  const wood = hexToRgb(P2.doors.woodMid);
  const woodDark = hexToRgb(P2.doors.woodDark);
  const trim = hexToRgb(P2.doors.archStone);

  // Top & bottom door jamb caps + threshold
  buf.fillRect(2, 0, 8, 3, trim);
  buf.fillRect(2, 0, 8, 1, frame);
  buf.fillRect(2, H - 3, 8, 3, trim);
  buf.fillRect(2, H - 1, 8, 1, frame);
  buf.fillRect(3, 3, 6, H - 6, sill);

  if (isOpen) {
    // Swung door leaf protruding slightly east/west leaving wide open sill
    buf.fillRect(2, 3, 8, 2, woodDark);
    buf.fillRect(3, 3, 6, 2, wood);
  } else {
    buf.fillRect(4, 3, 4, H - 6, woodDark);
    buf.fillRect(5, 4, 2, H - 8, wood);
  }

  return buf.toCanvas();
}

export class DoorAssetLibrary {
  private cache = new Map<DoorSpriteKey, HTMLCanvasElement>();

  getCanvas(key: DoorSpriteKey): HTMLCanvasElement {
    const existing = this.cache.get(key);
    if (existing) return existing;

    let canvas: HTMLCanvasElement;
    if (key === 'door_single_closed') canvas = renderArchedWoodDoor(false, false);
    else if (key === 'door_single_open') canvas = renderArchedWoodDoor(false, true);
    else if (key === 'door_double_closed') canvas = renderArchedWoodDoor(true, false);
    else if (key === 'door_double_open') canvas = renderArchedWoodDoor(true, true);
    else if (key === 'door_side_closed') canvas = renderSidePortalDoor(false);
    else canvas = renderSidePortalDoor(true);

    this.cache.set(key, canvas);
    return canvas;
  }

  getTextureKeyForDoor(door: DoorDef, isOpen: boolean): DoorSpriteKey {
    if (door.kind === 'double') return isOpen ? 'door_double_open' : 'door_double_closed';
    if (door.kind === 'side_portal' || door.axis === 'z') return isOpen ? 'door_side_open' : 'door_side_closed';
    return isOpen ? 'door_single_open' : 'door_single_closed';
  }
}

export const doorAssetLibrary = new DoorAssetLibrary();

/** BFS verification of 10-room + corridor + exterior circulation connectivity via DOOR_DEFS_2D */
export function verifyCirculationGraph(doors: DoorDef[] = DOOR_DEFS_2D): {
  connected: boolean;
  reachable: string[];
  unreachableRooms: string[];
} {
  const plan = computePlanGeometry();
  const adj = new Map<string, Set<string>>();
  const addEdge = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  for (const d of doors) {
    addEdge(d.navEdge[0], d.navEdge[1]);
  }

  const visited = new Set<string>(['exterior_plaza']);
  const queue = ['exterior_plaza'];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }

  const expectedRooms = plan.rooms.map((r: RoomZone) => r.id);
  const unreachableRooms = expectedRooms.filter(id => !visited.has(id));
  return {
    connected: unreachableRooms.length === 0,
    reachable: Array.from(visited),
    unreachableRooms,
  };
}

/** Checks whether a world coordinate (x, z) collides with a closed doorway barrier */
export function isPointBlockedByClosedDoor(
  x: number,
  z: number,
  openDoors: ReadonlySet<string>,
  doors: DoorDef[] = DOOR_DEFS_2D,
): boolean {
  for (const d of doors) {
    if (openDoors.has(d.id)) continue;
    const b = d.collisionBounds;
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      return true;
    }
  }
  return false;
}
