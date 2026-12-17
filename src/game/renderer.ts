import { BUILDING_DEFS, UNIT_DEFS, getUnitScale, getUnitSelectRadius } from './constants';
import { canPlaceBuilding, getSuppressionState, isPointInWaterAndBridge, isPointVisibleToFriendly } from './engine';
import { BattleState, Building, FactionFlagConfig, MapProp, Squad, Vec2 } from './types';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface RenderOptions {
  showSectorGrid?: boolean;
  showAcousticRipples?: boolean;
}

const THEME_PALETTES = {
  URBAN: {
    ground: '#7A705F',
    groundGrid: 'rgba(32, 30, 26, 0.055)',
    road: '#34383B',
    roadEdge: '#54585B',
    roadLine: 'rgba(229, 214, 167, 0.42)',
    foliageDark: '#26341E',
    foliageMid: '#3B4F2E',
    foliageLight: '#586E44',
  },
  ARID: {
    ground: '#9B876A',
    groundGrid: 'rgba(54, 42, 28, 0.055)',
    road: '#6C5C44',
    roadEdge: '#887458',
    roadLine: 'rgba(255,255,255,0)',
    foliageDark: '#333C24',
    foliageMid: '#4B5634',
    foliageLight: '#68744A',
  },
  TEMPERATE: {
    ground: '#435137',
    groundGrid: 'rgba(18, 26, 14, 0.075)',
    road: '#34383C',
    roadEdge: '#4E5357',
    roadLine: 'rgba(234, 198, 94, 0.55)',
    foliageDark: '#1C2B16',
    foliageMid: '#2E4424',
    foliageLight: '#496338',
  },
} as const;

const terrainPatternCache: Partial<Record<BattleState['theme'], CanvasPattern | null>> = {};
const terrainMacroPatternCache: Partial<Record<BattleState['theme'], CanvasPattern | null>> = {};
const asphaltPatternCache: { pattern: CanvasPattern | null; initialized: boolean } = {
  pattern: null,
  initialized: false,
};
const concreteRoofCache: { pattern: CanvasPattern | null; initialized: boolean } = {
  pattern: null,
  initialized: false,
};
const metalRoofCache: { pattern: CanvasPattern | null; initialized: boolean } = {
  pattern: null,
  initialized: false,
};
const filmGrainCache: { pattern: CanvasPattern | null; initialized: boolean } = {
  pattern: null,
  initialized: false,
};
let fogBufferCanvas: HTMLCanvasElement | null = null;
let fogImageData: ImageData | null = null;

function tileableValueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const hash = (ix: number, iy: number) => {
    const px = ((ix % period) + period) % period;
    const py = ((iy % period) + period) % period;
    let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
    h = ((h ^ (h >> 13)) * 1274126177) | 0;
    return ((h ^ (h >> 16)) >>> 0) / 4294967296;
  };
  const n00 = hash(xi, yi);
  const n10 = hash(xi + 1, yi);
  const n01 = hash(xi, yi + 1);
  const n11 = hash(xi + 1, yi + 1);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function getTerrainPattern(ctx: CanvasRenderingContext2D, theme: BattleState['theme']): CanvasPattern | null {
  if (terrainPatternCache[theme] !== undefined) return terrainPatternCache[theme] ?? null;
  if (typeof document === 'undefined') return null;

  const size = 384;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  const seed = theme === 'URBAN' ? 1047 : theme === 'ARID' ? 2247 : 3503;
  const baseRgb =
    theme === 'URBAN' ? [114, 106, 92] : theme === 'ARID' ? [156, 136, 106] : [64, 79, 53];

  // Pixel-level 5-octave fBm heightmap + NW-to-SE directional relief lighting
  const img = tctx.createImageData(size, size);
  const data = img.data;
  const heightMap = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f1 = tileableValueNoise(x / 64, y / 64, 6, seed);
      const f2 = tileableValueNoise(x / 32, y / 32, 12, seed + 17);
      const f3 = tileableValueNoise(x / 12, y / 12, 32, seed + 41);
      const f4 = tileableValueNoise(x / 4, y / 4, 96, seed + 89);
      const f5 = tileableValueNoise(x / 1.5, y / 1.5, 256, seed + 151);
      let h = f1 * 0.42 + f2 * 0.26 + f3 * 0.16 + f4 * 0.1 + f5 * 0.06;
      if (theme === 'ARID') {
        // Wind-rippled desert sand undulations
        h += Math.sin((x + y * 0.45) * 0.14 + f2 * 3.2) * 0.045;
      }
      heightMap[y * size + x] = h;
    }
  }

  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const h = heightMap[y * size + x];
      const dx = heightMap[y * size + xNext] - heightMap[y * size + xPrev];
      const dy = heightMap[yNext * size + x] - heightMap[yPrev * size + x];
      const relief = (-dx - dy) * 76;
      const shade = (h - 0.5) * 48 + relief;

      const idx = (y * size + x) * 4;
      let r = baseRgb[0] + shade;
      let g = baseRgb[1] + shade * 0.96;
      let b = baseRgb[2] + shade * 0.88;

      if (theme === 'TEMPERATE') {
        if (h > 0.56) {
          g += 12;
          r -= 5;
        } else if (h < 0.41) {
          r += 8;
          g += 3;
          b -= 4;
        }
      } else if (theme === 'ARID') {
        if (h > 0.57) {
          r += 9;
          g += 7;
          b += 3;
        } else if (h < 0.42) {
          r -= 8;
          g -= 7;
          b -= 5;
        }
      } else if (theme === 'URBAN') {
        if (h > 0.58) {
          r += 7;
          g += 7;
          b += 6;
        }
      }

      data[idx] = Math.max(0, Math.min(255, r));
      data[idx + 1] = Math.max(0, Math.min(255, g));
      data[idx + 2] = Math.max(0, Math.min(255, b));
      data[idx + 3] = 255;
    }
  }
  tctx.putImageData(img, 0, 0);

  // Organic soil patches, scrub grass tufts, dry cracks, and micro-pebbles
  let pSeed = seed * 31;
  const rand = () => {
    pSeed = (pSeed * 1664525 + 1013904223) % 4294967296;
    return pSeed / 4294967296;
  };

  // Faint soil erosion & moss mottling
  for (let i = 0; i < 22; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 12 + rand() * 24;
    const g = tctx.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(
      0,
      theme === 'TEMPERATE'
        ? 'rgba(38, 52, 26, 0.20)'
        : theme === 'ARID'
        ? 'rgba(116, 95, 68, 0.16)'
        : 'rgba(66, 62, 56, 0.18)'
    );
    g.addColorStop(1, 'rgba(0,0,0,0)');
    tctx.fillStyle = g;
    tctx.beginPath();
    tctx.arc(x, y, rad, 0, Math.PI * 2);
    tctx.fill();
  }

  // Multi-blade grass tufts & desert scrub
  for (let i = 0; i < 120; i++) {
    const x = rand() * (size - 16);
    const y = rand() * (size - 16);
    tctx.strokeStyle =
      theme === 'TEMPERATE'
        ? i % 2 === 0
          ? 'rgba(26, 44, 18, 0.42)'
          : 'rgba(84, 106, 58, 0.34)'
        : theme === 'ARID'
        ? 'rgba(104, 88, 58, 0.28)'
        : 'rgba(46, 48, 38, 0.25)';
    tctx.lineWidth = 0.9;
    for (let b = -1; b <= 1; b++) {
      tctx.beginPath();
      tctx.moveTo(x, y);
      tctx.lineTo(x + b * 2.4 + (rand() - 0.5) * 3, y - 3 - rand() * 4);
      tctx.stroke();
    }
  }

  // Sun-baked pebbles & aggregate stones with micro-shadows
  for (let i = 0; i < 85; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const pr = 0.7 + rand() * 1.5;
    tctx.fillStyle = 'rgba(0,0,0,0.28)';
    tctx.beginPath();
    tctx.arc(x + 0.9, y + 0.9, pr, 0, Math.PI * 2);
    tctx.fill();
    tctx.fillStyle =
      theme === 'ARID'
        ? i % 3 === 0
          ? '#D4C2A3'
          : '#A79374'
        : i % 3 === 0
        ? '#9B9486'
        : '#736D63';
    tctx.beginPath();
    tctx.arc(x, y, pr, 0, Math.PI * 2);
    tctx.fill();
  }

  const pat = ctx.createPattern(tile, 'repeat');
  terrainPatternCache[theme] = pat;
  return pat;
}

function getTerrainMacroPattern(ctx: CanvasRenderingContext2D, theme: BattleState['theme']): CanvasPattern | null {
  if (terrainMacroPatternCache[theme] !== undefined) return terrainMacroPatternCache[theme] ?? null;
  if (typeof document === 'undefined') return null;

  const size = 512;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const mctx = tile.getContext('2d');
  if (!mctx) return null;

  const seed = theme === 'URBAN' ? 5113 : theme === 'ARID' ? 6229 : 7331;
  const img = mctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Domain-warped macro noise (mirrors terrain_variation.gdshader)
      const wx = tileableValueNoise(x / 128, y / 128, 4, seed);
      const wy = tileableValueNoise(x / 128, y / 128, 4, seed + 29);
      const macro = tileableValueNoise(x / 128 + wx * 1.4, y / 128 + wy * 1.4, 4, seed + 71);
      const scorch = tileableValueNoise(x / 64, y / 64, 8, seed + 113);
      const idx = (y * size + x) * 4;

      if (macro > 0.54) {
        const a = Math.min(1, (macro - 0.54) * 2.2);
        data[idx] = theme === 'ARID' ? 92 : 34;
        data[idx + 1] = theme === 'ARID' ? 76 : 30;
        data[idx + 2] = theme === 'ARID' ? 54 : 24;
        data[idx + 3] = Math.round(a * 58);
      } else if (macro < 0.42) {
        const a = Math.min(1, (0.42 - macro) * 2.1);
        data[idx] = theme === 'TEMPERATE' ? 104 : 176;
        data[idx + 1] = theme === 'TEMPERATE' ? 98 : 158;
        data[idx + 2] = theme === 'TEMPERATE' ? 76 : 124;
        data[idx + 3] = Math.round(a * 36);
      } else if (scorch > 0.72) {
        const a = Math.min(1, (scorch - 0.72) * 3.5);
        data[idx] = 18;
        data[idx + 1] = 16;
        data[idx + 2] = 15;
        data[idx + 3] = Math.round(a * 52);
      }
    }
  }
  mctx.putImageData(img, 0, 0);

  const pat = ctx.createPattern(tile, 'repeat');
  terrainMacroPatternCache[theme] = pat;
  return pat;
}

function getFilmGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (filmGrainCache.initialized) return filmGrainCache.pattern;
  filmGrainCache.initialized = true;
  if (typeof document === 'undefined') return null;

  const size = 160;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const gctx = tile.getContext('2d');
  if (!gctx) return null;

  const img = gctx.createImageData(size, size);
  const data = img.data;
  let s = 49157;
  for (let i = 0; i < size * size; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = s & 255;
    const idx = i * 4;
    const bright = v > 128;
    data[idx] = bright ? 240 : 12;
    data[idx + 1] = bright ? 240 : 12;
    data[idx + 2] = bright ? 240 : 12;
    data[idx + 3] = Math.round((Math.abs(v - 128) / 128) * 18);
  }
  gctx.putImageData(img, 0, 0);
  filmGrainCache.pattern = ctx.createPattern(tile, 'repeat');
  return filmGrainCache.pattern;
}

function getAsphaltPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (asphaltPatternCache.initialized) return asphaltPatternCache.pattern;
  asphaltPatternCache.initialized = true;
  if (typeof document === 'undefined') return null;

  const size = 160;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const actx = tile.getContext('2d');
  if (!actx) return null;

  const img = actx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const coarse = tileableValueNoise(x / 20, y / 20, 8, 911);
      const mid = tileableValueNoise(x / 6, y / 6, 26, 953);
      const grit = tileableValueNoise(x / 1.8, y / 1.8, 88, 997);
      const v = 46 + (coarse - 0.5) * 14 + (mid - 0.5) * 10 + (grit - 0.5) * 20;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, v));
      data[idx + 1] = Math.max(0, Math.min(255, v + 2));
      data[idx + 2] = Math.max(0, Math.min(255, v + 4));
      data[idx + 3] = 255;
    }
  }
  actx.putImageData(img, 0, 0);

  let seed = 88211;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  // Tarred asphalt cracks & expansion hairline fissures
  actx.strokeStyle = 'rgba(12, 13, 15, 0.58)';
  actx.lineWidth = 1.0;
  for (let i = 0; i < 12; i++) {
    const x = rand() * 145;
    const y = rand() * 145;
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + (rand() - 0.5) * 24, y + (rand() - 0.5) * 22);
    actx.lineTo(x + (rand() - 0.5) * 36, y + (rand() - 0.5) * 34);
    actx.stroke();
  }

  // Mineral aggregate flecks
  for (let i = 0; i < 45; i++) {
    actx.fillStyle = i % 2 === 0 ? 'rgba(155,160,165,0.16)' : 'rgba(20,22,24,0.22)';
    actx.fillRect(rand() * size, rand() * size, 1.3, 1.3);
  }

  asphaltPatternCache.pattern = ctx.createPattern(tile, 'repeat');
  return asphaltPatternCache.pattern;
}

function getConcreteRoofPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (concreteRoofCache.initialized) return concreteRoofCache.pattern;
  concreteRoofCache.initialized = true;
  if (typeof document === 'undefined') return null;

  const size = 96;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const cctx = tile.getContext('2d');
  if (!cctx) return null;

  const img = cctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f1 = tileableValueNoise(x / 16, y / 16, 6, 443);
      const f2 = tileableValueNoise(x / 3, y / 3, 32, 709);
      const shade = (f1 - 0.5) * 22 + (f2 - 0.5) * 16;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, 134 + shade));
      data[idx + 1] = Math.max(0, Math.min(255, 126 + shade));
      data[idx + 2] = Math.max(0, Math.min(255, 114 + shade));
      data[idx + 3] = 255;
    }
  }
  cctx.putImageData(img, 0, 0);
  cctx.strokeStyle = 'rgba(0,0,0,0.14)';
  cctx.lineWidth = 1;
  cctx.strokeRect(0.5, 0.5, size - 1, size - 1);
  cctx.beginPath();
  cctx.moveTo(0, size / 2);
  cctx.lineTo(size, size / 2);
  cctx.stroke();

  concreteRoofCache.pattern = ctx.createPattern(tile, 'repeat');
  return concreteRoofCache.pattern;
}

function getMetalRoofPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (metalRoofCache.initialized) return metalRoofCache.pattern;
  metalRoofCache.initialized = true;
  if (typeof document === 'undefined') return null;

  const tile = document.createElement('canvas');
  tile.width = 16;
  tile.height = 64;
  const mctx = tile.getContext('2d');
  if (!mctx) return null;

  const grad = mctx.createLinearGradient(0, 0, 16, 0);
  grad.addColorStop(0, '#4E5559');
  grad.addColorStop(0.25, '#687176');
  grad.addColorStop(0.5, '#586064');
  grad.addColorStop(0.75, '#42484C');
  grad.addColorStop(1, '#4E5559');
  mctx.fillStyle = grad;
  mctx.fillRect(0, 0, 16, 64);
  mctx.fillStyle = 'rgba(0,0,0,0.12)';
  mctx.fillRect(0, 31, 16, 1);

  metalRoofCache.pattern = ctx.createPattern(tile, 'repeat');
  return metalRoofCache.pattern;
}

export function renderBattlefield(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: BattleState,
  camera: CameraState,
  selectionBox: { startX: number; startY: number; endX: number; endY: number } | null,
  hoverWorld: Vec2 | null,
  options?: RenderOptions
) {
  const palette = THEME_PALETTES[state.theme];
  const simTime = state.stats.elapsedSeconds;
  const showGrid = options?.showSectorGrid ?? true;
  const showAcoustics = options?.showAcousticRipples ?? true;

  ctx.save();
  ctx.fillStyle = '#0D1211';
  ctx.fillRect(0, 0, width, height);

  ctx.translate(width / 2, height / 2);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  // 1. Photorealistic Base Terrain + Non-Repeating World-Space Macro Mud/Scorch Variation
  const pat = getTerrainPattern(ctx, state.theme);
  const halfVisW = width / (2 * camera.zoom) + 64;
  const halfVisH = height / (2 * camera.zoom) + 64;
  const visMinX = camera.x - halfVisW;
  const visMaxX = camera.x + halfVisW;
  const visMinY = camera.y - halfVisH;
  const visMaxY = camera.y + halfVisH;
  ctx.fillStyle = pat ?? palette.ground;
  ctx.fillRect(visMinX, visMinY, halfVisW * 2, halfVisH * 2);

  const macroPat = getTerrainMacroPattern(ctx, state.theme);
  if (macroPat) {
    ctx.save();
    ctx.scale(1.63, 1.47);
    ctx.fillStyle = macroPat;
    ctx.fillRect(visMinX / 1.63, visMinY / 1.47, (halfVisW * 2) / 1.63, (halfVisH * 2) / 1.47);
    ctx.restore();
  }

  // Subtle ambient terrain variation & perimeter sector boundary line
  const mapVignette = ctx.createRadialGradient(
    state.width / 2,
    state.height / 2,
    Math.min(state.width, state.height) * 0.25,
    state.width / 2,
    state.height / 2,
    Math.max(state.width, state.height) * 0.72
  );
  mapVignette.addColorStop(0, 'rgba(255, 248, 228, 0.025)');
  mapVignette.addColorStop(1, 'rgba(10, 14, 12, 0.16)');
  ctx.fillStyle = mapVignette;
  ctx.fillRect(0, 0, state.width, state.height);

  // Faint military MGRS grid overlay (viewport culled)
  if (showGrid) {
    const startGx = Math.max(0, Math.floor(visMinX / 100) * 100);
    const endGx = Math.min(state.width, visMaxX);
    const startGy = Math.max(0, Math.floor(visMinY / 100) * 100);
    const endGy = Math.min(state.height, visMaxY);
    const clampVisMinY = Math.max(0, visMinY);
    const clampVisMaxY = Math.min(state.height, visMaxY);
    const clampVisMinX = Math.max(0, visMinX);
    const clampVisMaxX = Math.min(state.width, visMaxX);
    ctx.strokeStyle = palette.groundGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = startGx; gx <= endGx; gx += 100) {
      ctx.moveTo(gx, clampVisMinY);
      ctx.lineTo(gx, clampVisMaxY);
    }
    for (let gy = startGy; gy <= endGy; gy += 100) {
      ctx.moveTo(clampVisMinX, gy);
      ctx.lineTo(clampVisMaxX, gy);
    }
    ctx.stroke();
  }

  // 2. Stratified Rocky Elevation Ridges, Talus Scree & Cliff Escarpments (viewport culled)
  for (const ridge of state.elevationRidges) {
    const rMargin = Math.max(ridge.rx, ridge.ry) + 40;
    if (
      ridge.x < visMinX - rMargin ||
      ridge.x > visMaxX + rMargin ||
      ridge.y < visMinY - rMargin ||
      ridge.y > visMaxY + rMargin
    ) {
      continue;
    }
    ctx.save();
    ctx.translate(ridge.x, ridge.y);
    ctx.rotate(ridge.rotation);

    const drawStrataPoly = (scale: number, offX: number, offY: number) => {
      ctx.beginPath();
      const pts = 22;
      for (let i = 0; i <= pts; i++) {
        const a = (i / pts) * Math.PI * 2;
        const jag =
          1 +
          Math.sin(a * 5 + ridge.x * 0.02) * 0.1 +
          Math.cos(a * 8 + ridge.y * 0.03) * 0.06;
        const px = offX + Math.cos(a) * ridge.rx * scale * jag;
        const py = offY + Math.sin(a) * ridge.ry * scale * jag;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Broad ambient ground shadow & SE escarpment cliff cast shadow
    drawStrataPoly(1.06, 18, 22);
    ctx.fillStyle = 'rgba(12, 10, 7, 0.24)';
    ctx.fill();
    drawStrataPoly(1.01, 10, 12);
    ctx.fillStyle = 'rgba(16, 13, 9, 0.34)';
    ctx.fill();

    // Scattered talus boulders around base skirt
    ctx.fillStyle = state.theme === 'TEMPERATE' ? 'rgba(68, 72, 58, 0.6)' : 'rgba(116, 98, 74, 0.6)';
    for (let b = 0; b < 14; b++) {
      const ba = b * 0.45 + ridge.x * 0.01;
      const bx = Math.cos(ba) * ridge.rx * 0.96;
      const by = Math.sin(ba) * ridge.ry * 0.96;
      ctx.beginPath();
      ctx.ellipse(bx, by, 5 + (b % 3) * 2.2, 3.2 + (b % 2) * 1.5, ba, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let ring = 4; ring >= 1; ring--) {
      const scale = ring / 4;
      const grad = ctx.createLinearGradient(
        -ridge.rx * scale,
        -ridge.ry * scale,
        ridge.rx * scale,
        ridge.ry * scale
      );
      if (state.theme === 'TEMPERATE') {
        grad.addColorStop(0, ring === 1 ? 'rgba(128, 138, 102, 0.62)' : 'rgba(84, 94, 68, 0.54)');
        grad.addColorStop(1, ring === 1 ? 'rgba(54, 64, 42, 0.62)' : 'rgba(34, 42, 28, 0.56)');
      } else {
        grad.addColorStop(0, ring === 1 ? 'rgba(208, 184, 146, 0.66)' : 'rgba(166, 144, 110, 0.56)');
        grad.addColorStop(1, ring === 1 ? 'rgba(118, 96, 70, 0.64)' : 'rgba(82, 64, 44, 0.56)');
      }
      drawStrataPoly(scale, -ring * 1.4, -ring * 1.4);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(36, 28, 20, 0.46)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Sunlit NW rim highlight
      ctx.strokeStyle = 'rgba(248, 236, 208, 0.17)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(-ring * 1.4, -ring * 1.4, Math.min(ridge.rx, ridge.ry) * scale * 0.9, Math.PI * 0.95, Math.PI * 1.65);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Textured Roads with Dust Verges, Concrete Curbs, Tire Rut Wear & Painted Centerlines
  const asphaltPat = getAsphaltPattern(ctx);
  for (const road of state.roads) {
    if (road.points.length < 2) continue;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer compacted shoulder dirt/gravel fade
    ctx.strokeStyle = state.theme === 'ARID' ? 'rgba(94, 78, 54, 0.55)' : 'rgba(58, 54, 46, 0.62)';
    ctx.lineWidth = road.width + 24;
    ctx.beginPath();
    ctx.moveTo(road.points[0].x, road.points[0].y);
    for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
    ctx.stroke();

    // Concrete curb / stone shoulder lip
    ctx.strokeStyle = palette.roadEdge;
    ctx.lineWidth = road.width + 8;
    ctx.beginPath();
    ctx.moveTo(road.points[0].x, road.points[0].y);
    for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
    ctx.stroke();

    // Main weathered asphalt / desert track
    ctx.strokeStyle = state.theme === 'ARID' ? palette.road : asphaltPat ?? palette.road;
    ctx.lineWidth = road.width;
    ctx.beginPath();
    ctx.moveTo(road.points[0].x, road.points[0].y);
    for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
    ctx.stroke();

    // Dual worn vehicle tire tracks
    ctx.strokeStyle = 'rgba(10, 11, 13, 0.25)';
    ctx.lineWidth = road.width * 0.52;
    ctx.beginPath();
    ctx.moveTo(road.points[0].x, road.points[0].y);
    for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
    ctx.stroke();

    // Faint central crown highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = road.width * 0.18;
    ctx.beginPath();
    ctx.moveTo(road.points[0].x, road.points[0].y);
    for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
    ctx.stroke();

    if (state.theme !== 'ARID') {
      ctx.save();
      ctx.setLineDash([18, 16]);
      ctx.strokeStyle = palette.roadLine;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(road.points[0].x, road.points[0].y);
      for (let i = 1; i < road.points.length; i++) ctx.lineTo(road.points[i].x, road.points[i].y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3a-2. Airfield Concrete Runways & Taxiways
  for (const rw of state.runways) {
    ctx.save();
    ctx.translate(rw.x, rw.y);
    ctx.rotate(rw.rotation);

    const hw = rw.length / 2;
    const hh = rw.width / 2;

    // Compacted gravel runway shoulder apron
    ctx.fillStyle = 'rgba(108, 92, 68, 0.52)';
    ctx.fillRect(-hw - 18, -hh - 14, rw.length + 36, rw.width + 28);

    // Main poured concrete tarmac slab
    ctx.fillStyle = asphaltPat ?? '#3A3E42';
    ctx.fillRect(-hw, -hh, rw.length, rw.width);
    ctx.fillStyle = 'rgba(130, 136, 140, 0.24)';
    ctx.fillRect(-hw, -hh, rw.length, rw.width);

    // Concrete slab expansion joints
    ctx.strokeStyle = 'rgba(15, 18, 20, 0.28)';
    ctx.lineWidth = 1;
    for (let sx = -hw + 60; sx < hw; sx += 60) {
      ctx.beginPath();
      ctx.moveTo(sx, -hh);
      ctx.lineTo(sx, hh);
      ctx.stroke();
    }

    if (rw.width >= 120) {
      // Main Runway Markings: side white edge stripes, piano-key thresholds, dashed centerline, rubber skid marks
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.65)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-hw + 12, -hh + 8);
      ctx.lineTo(hw - 12, -hh + 8);
      ctx.moveTo(-hw + 12, hh - 8);
      ctx.lineTo(hw - 12, hh - 8);
      ctx.stroke();

      // Threshold piano-key bars & overrun yellow blast-pad chevrons at both ends
      ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
      for (let py = -hh + 16; py <= hh - 24; py += 16) {
        ctx.fillRect(-hw + 24, py, 36, 8);
        ctx.fillRect(hw - 60, py, 36, 8);
      }

      // Precision touchdown zone aiming point blocks
      ctx.fillRect(-hw + 210, -hh + 28, 56, 12);
      ctx.fillRect(-hw + 210, hh - 40, 56, 12);
      ctx.fillRect(hw - 266, -hh + 28, 56, 12);
      ctx.fillRect(hw - 266, hh - 40, 56, 12);

      // Blast-pad overrun yellow chevrons
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.55)';
      ctx.lineWidth = 3;
      for (const cxOff of [-hw - 12, hw + 12]) {
        const dir = cxOff < 0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(cxOff - dir * 10, -hh + 22);
        ctx.lineTo(cxOff + dir * 10, 0);
        ctx.lineTo(cxOff - dir * 10, hh - 22);
        ctx.stroke();
      }

      // Dashed runway centerline
      ctx.setLineDash([42, 34]);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.75)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-hw + 95, 0);
      ctx.lineTo(hw - 95, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      // Touchdown zone dark rubber tire skid streaks
      ctx.fillStyle = 'rgba(15, 17, 19, 0.34)';
      for (let k = -2; k <= 2; k++) {
        ctx.fillRect(-hw + 210, k * 14 - 4, 180, 4);
        ctx.fillRect(hw - 390, k * 14 - 4, 180, 4);
      }
    } else {
      // Taxiway yellow centerline + shoulder edge line
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.72)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-hw + 10, 0);
      ctx.lineTo(hw - 10, 0);
      ctx.stroke();
    }

    // Perimeter edge lamps
    for (let lx = -hw + 40; lx <= hw - 40; lx += 140) {
      ctx.fillStyle = rw.width >= 120 ? 'rgba(254, 240, 138, 0.65)' : 'rgba(96, 165, 250, 0.65)';
      ctx.beginPath();
      ctx.arc(lx, -hh + 3, 2.1, 0, Math.PI * 2);
      ctx.arc(lx, hh - 3, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // 3a-3. Photorealistic Waterways (Euphrates River & Streams)
  for (const w of state.waterways) {
    if (w.points.length < 2) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const traceRiver = () => {
      ctx.beginPath();
      ctx.moveTo(w.points[0].x, w.points[0].y);
      for (let i = 1; i < w.points.length; i++) {
        ctx.lineTo(w.points[i].x, w.points[i].y);
      }
    };

    // Outer damp earth/sand embankment border
    ctx.strokeStyle = state.theme === 'ARID' ? 'rgba(104, 82, 54, 0.65)' : 'rgba(54, 48, 36, 0.68)';
    ctx.lineWidth = w.width + 64;
    traceRiver();
    ctx.stroke();

    // Muddy/sandy inner riverbank silt border
    ctx.strokeStyle = state.theme === 'ARID' ? 'rgba(136, 110, 74, 0.85)' : 'rgba(74, 66, 50, 0.82)';
    ctx.lineWidth = w.width + 42;
    traceRiver();
    ctx.stroke();

    // Shallow sunlit sandy-olive water shelves + shoreline foam edge
    ctx.strokeStyle = state.theme === 'ARID' ? '#5E7466' : '#3C5954';
    ctx.lineWidth = w.width + 14;
    traceRiver();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(214, 238, 245, 0.14)';
    ctx.lineWidth = w.width + 8;
    traceRiver();
    ctx.stroke();

    // Main river channel
    ctx.strokeStyle = state.theme === 'ARID' ? '#2A555C' : '#1F4652';
    ctx.lineWidth = w.width - 12;
    traceRiver();
    ctx.stroke();

    // Deep central river current channel
    ctx.strokeStyle = state.theme === 'ARID' ? '#17363F' : '#112A35';
    ctx.lineWidth = w.width * 0.56;
    traceRiver();
    ctx.stroke();

    // Animated drifting water current ripples & sunlight glints
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.16)';
    ctx.lineWidth = 2;
    ctx.setLineDash([28, 42]);
    ctx.lineDashOffset = -simTime * 24;
    traceRiver();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([14, 54]);
    ctx.lineDashOffset = -simTime * 34 + 22;
    traceRiver();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 3a-4. Bridges & Shallow River Fords
  for (const br of state.bridges) {
    ctx.save();
    ctx.translate(br.x, br.y);
    ctx.rotate(br.rotation);

    const hw = br.w / 2;
    const hh = br.h / 2;

    if (br.kind === 'FORD') {
      // Submerged cobble-gravel ford causeway with foaming white-water ripples
      ctx.fillStyle = 'rgba(138, 118, 88, 0.62)';
      ctx.fillRect(-hw, -hh, br.w, br.h);
      ctx.fillStyle = 'rgba(106, 92, 68, 0.55)';
      for (let gx = -hw + 14; gx < hw - 10; gx += 22) {
        for (let gy = -hh + 10; gy < hh - 8; gy += 18) {
          ctx.beginPath();
          ctx.ellipse(gx, gy, 8, 5, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Shallow water flow over ford + white foam lines
      ctx.fillStyle = 'rgba(42, 85, 92, 0.36)';
      ctx.fillRect(-hw, -hh, br.w, br.h);
      ctx.strokeStyle = 'rgba(226, 242, 254, 0.45)';
      ctx.lineWidth = 1.6;
      const wave = (simTime * 18) % 24;
      for (let fx = -hw + 20; fx < hw - 20; fx += 34) {
        ctx.beginPath();
        ctx.moveTo(fx, -hh + wave * 0.4);
        ctx.lineTo(fx + 6, hh - 8);
        ctx.stroke();
      }
    } else {
      // Cast bridge shadow onto water below
      ctx.fillStyle = 'rgba(8, 12, 14, 0.44)';
      ctx.fillRect(-hw + 10, -hh + 16, br.w, br.h);

      // Animated river eddy foam curling around concrete abutment piers
      const eddyWave = Math.sin(simTime * 3.6 + br.x * 0.02) * 3;
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.38)';
      ctx.lineWidth = 1.6;
      for (const px of [-hw + 3, hw - 3]) {
        ctx.beginPath();
        ctx.arc(px, -hh - 6 + eddyWave * 0.4, 14, Math.PI * 0.85, Math.PI * 2.15);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, hh + 6 + eddyWave * 0.4, 14, -Math.PI * 0.15, Math.PI * 1.15);
        ctx.stroke();
      }

      // Reinforced concrete abutment piers at riverbanks
      ctx.fillStyle = '#57534E';
      ctx.fillRect(-hw - 8, -hh - 6, 22, br.h + 12);
      ctx.fillRect(hw - 14, -hh - 6, 22, br.h + 12);

      // Bridge roadway deck & concrete expansion seams
      ctx.fillStyle = asphaltPat ?? '#3A3E42';
      ctx.fillRect(-hw, -hh, br.w, br.h);
      ctx.strokeStyle = 'rgba(15, 18, 20, 0.34)';
      ctx.lineWidth = 1;
      for (let jx = -hw + 36; jx < hw - 12; jx += 36) {
        ctx.beginPath();
        ctx.moveTo(jx, -hh + 7);
        ctx.lineTo(jx, hh - 7);
        ctx.stroke();
      }

      // Dashed highway lane markings
      ctx.setLineDash([16, 14]);
      ctx.strokeStyle = 'rgba(229, 214, 167, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-hw + 6, 0);
      ctx.lineTo(hw - 6, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      // Concrete Jersey side parapets + NW bevel highlight
      ctx.fillStyle = '#9CA3AF';
      ctx.fillRect(-hw, -hh, br.w, 7);
      ctx.fillRect(-hw, hh - 7, br.w, 7);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(-hw, -hh, br.w, 1.5);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-hw, -hh, br.w, br.h);

      if (br.kind === 'STEEL_TRUSS') {
        // Overhead riveted steel Pratt truss girders & cross-bracing
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(-hw + 4, -hh + 4);
        ctx.lineTo(hw - 4, -hh + 4);
        ctx.moveTo(-hw + 4, hh - 4);
        ctx.lineTo(hw - 4, hh - 4);
        ctx.stroke();

        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2.4;
        const bays = 6;
        const bayW = (br.w - 16) / bays;
        for (let i = 0; i <= bays; i++) {
          const x = -hw + 8 + i * bayW;
          ctx.beginPath();
          ctx.moveTo(x, -hh + 4);
          ctx.lineTo(x, hh - 4);
          if (i < bays) {
            ctx.moveTo(x, -hh + 4);
            ctx.lineTo(x + bayW, hh - 4);
            ctx.moveTo(x, hh - 4);
            ctx.lineTo(x + bayW, -hh + 4);
          }
          ctx.stroke();
        }
        // Gusset plate rivets at chord intersections
        ctx.fillStyle = '#94A3B8';
        for (let i = 0; i <= bays; i++) {
          const x = -hw + 8 + i * bayW;
          ctx.fillRect(x - 1.6, -hh + 2.4, 3.2, 3.2);
          ctx.fillRect(x - 1.6, hh - 5.6, 3.2, 3.2);
        }
      }
    }
    ctx.restore();
  }

  // 3b. Dynamic Urban Crosswalks, Storm Drains, Curb Puddles & Desert Wind Streaks
  if (state.theme === 'URBAN') {
    ctx.save();
    const hRoads = state.roads.filter(
      (r) => r.points.length === 2 && Math.abs(r.points[0].y - r.points[1].y) < 10
    );
    const vRoads = state.roads.filter(
      (r) => r.points.length === 2 && Math.abs(r.points[0].x - r.points[1].x) < 10
    );
    for (const vr of vRoads) {
      const gx = vr.points[0].x;
      for (const hr of hRoads) {
        const gy = hr.points[0].y;
        const hw = Math.round(vr.width * 0.5 + 8);
        const hh = Math.round(hr.width * 0.5 + 8);
        // Crosswalk zebra stripes on horizontal & vertical approaches
        ctx.fillStyle = 'rgba(226, 232, 240, 0.24)';
        for (let s = -28; s <= 28; s += 14) {
          ctx.fillRect(gx - hw - 18, gy + s - 3, 18, 6);
          ctx.fillRect(gx + hw, gy + s - 3, 18, 6);
          ctx.fillRect(gx + s - 3, gy - hh - 18, 6, 18);
          ctx.fillRect(gx + s - 3, gy + hh, 6, 18);
        }
        // Iron manhole cover
        ctx.fillStyle = '#202427';
        ctx.beginPath();
        ctx.arc(gx + 20, gy + 20, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
    // Subtle rain puddles on main avenues
    for (let i = 0; i < 6; i++) {
      const px = 980 + i * 680;
      const py = state.height * 0.5 + (i % 2 === 0 ? -18 : 22);
      const rx = 24 + (i % 3) * 4;
      const ry = 11 + (i % 2) * 3;
      const pud = ctx.createRadialGradient(px, py, 2, px, py, rx);
      pud.addColorStop(0, 'rgba(148, 163, 184, 0.16)');
      pud.addColorStop(0.75, 'rgba(30, 41, 59, 0.22)');
      pud.addColorStop(1, 'rgba(30, 41, 59, 0)');
      ctx.fillStyle = pud;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (state.theme === 'ARID') {
    ctx.save();
    ctx.strokeStyle = 'rgba(224, 204, 168, 0.12)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 22; i++) {
      const sx = ((i * 397) % (state.width - 200)) + 100;
      const sy = ((i * 271) % (state.height - 200)) + 100;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + 48, sy - 10, sx + 96, sy + 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Capture Sectors
  for (const sec of state.sectors) {
    const ownerColor =
      sec.owner === 'FRIENDLY'
        ? '#3B82F6'
        : sec.owner === 'HOSTILE'
        ? '#EF4444'
        : '#CBD5E1';

    ctx.save();
    ctx.beginPath();
    ctx.arc(sec.x, sec.y, sec.radius, 0, Math.PI * 2);
    ctx.fillStyle =
      sec.owner === 'FRIENDLY'
        ? 'rgba(59, 130, 246, 0.09)'
        : sec.owner === 'HOSTILE'
        ? 'rgba(239, 68, 68, 0.09)'
        : 'rgba(203, 213, 225, 0.05)';
    ctx.fill();

    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = ownerColor;
    ctx.stroke();
    ctx.setLineDash([]);

    if (Math.abs(sec.captureProgress) > 1 && Math.abs(sec.captureProgress) < 100) {
      const frac = Math.abs(sec.captureProgress) / 100;
      ctx.beginPath();
      ctx.arc(sec.x, sec.y, sec.radius - 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.strokeStyle = sec.captureProgress > 0 ? '#60A5FA' : '#F87171';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(20, 24, 22, 0.90)';
    ctx.beginPath();
    ctx.arc(sec.x, sec.y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = ownerColor;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sec.code, sec.x, sec.y);

    if (sec.isObjective) {
      // Clean word-free gold tactical star pip on top of objective ring
      const sy = sec.y - 25;
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 5.5 : 2.3;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const px = sec.x + Math.cos(a) * r;
        const py = sy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(17, 22, 21, 0.9)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    if (sec.owner !== 'NEUTRAL') {
      const poleX = sec.x + 21;
      const poleY = sec.y + 8;
      const sectorFlag: FactionFlagConfig =
        sec.owner === 'FRIENDLY'
          ? state.playerFlag
          : {
              layout: 'DIAGONAL',
              primaryColor: '#7F1D1D',
              secondaryColor: '#1F2937',
              tertiaryColor: '#EF4444',
              emblem: 'SWORDS',
              emblemColor: '#FCA5A5',
            };
      drawFlagpoleWithClothFlag(ctx, sectorFlag, poleX, poleY, 24, 22, 13, simTime, sec.x * 0.03);
    }
    ctx.restore();
  }

  // 5. Realistic Fortification Cover Nodes (viewport culled)
  for (const cov of state.coverNodes) {
    if (cov.x < visMinX - 45 || cov.x > visMaxX + 45 || cov.y < visMinY - 45 || cov.y > visMaxY + 45) continue;
    ctx.save();
    ctx.translate(cov.x, cov.y);
    ctx.rotate(cov.angle);

    if (cov.kind === 'SANDBAG') {
      ctx.strokeStyle = 'rgba(0,0,0,0.40)';
      ctx.lineWidth = 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(2.2, 2.2, 15, -1.0, 1.0);
      ctx.stroke();

      for (let i = -3; i <= 3; i++) {
        const a = i * 0.28;
        const bx = Math.cos(a) * 15;
        const by = Math.sin(a) * 15;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(a + Math.PI / 2);
        ctx.fillStyle = i % 2 === 0 ? '#C9B48A' : '#B59E74';
        ctx.fillRect(-5, -3.4, 10, 6.8);
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(-4.5, -3, 9, 2);
        ctx.strokeStyle = '#756446';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(-5, -3.4, 10, 6.8);
        ctx.restore();
      }
    } else if (cov.kind === 'BARRIER') {
      ctx.fillStyle = 'rgba(0,0,0,0.40)';
      ctx.fillRect(-1, -15, 11, 35);
      ctx.fillStyle = '#9EA4A8';
      ctx.fillRect(-4, -16, 8, 32);
      ctx.fillStyle = '#C4CACD';
      ctx.fillRect(-3.5, -15.5, 3, 31);
      ctx.fillStyle = '#D97706';
      ctx.fillRect(-4, -16, 8, 5);
      ctx.fillRect(-4, 11, 8, 5);
      ctx.strokeStyle = '#4B5053';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-4, -16, 8, 32);
    } else if (cov.kind === 'WALL') {
      ctx.fillStyle = 'rgba(0,0,0,0.36)';
      ctx.fillRect(-1, -16, 9, 36);
      ctx.fillStyle = '#736A5C';
      ctx.fillRect(-3, -18, 6, 36);
      ctx.fillStyle = '#968B7A';
      ctx.fillRect(-3, -18, 2.5, 36);
      ctx.strokeStyle = '#3F3A32';
      ctx.lineWidth = 1;
      ctx.strokeRect(-3, -18, 6, 36);
    } else {
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 17);
      grad.addColorStop(0, 'rgba(26, 20, 14, 0.82)');
      grad.addColorStop(0.65, 'rgba(64, 54, 42, 0.58)');
      grad.addColorStop(1, 'rgba(92, 80, 64, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 5b. Ground Decals (Shell Craters, Persistent Segmented Tank Treads & Scorch Marks — viewport culled)
  for (const dec of state.decals) {
    if (dec.x < visMinX - 40 || dec.x > visMaxX + 40 || dec.y < visMinY - 40 || dec.y > visMaxY + 40) continue;
    ctx.save();
    if (dec.kind === 'CRATER') {
      const grad = ctx.createRadialGradient(dec.x, dec.y, 1, dec.x, dec.y, dec.radius);
      grad.addColorStop(0, 'rgba(16, 12, 9, 0.88)');
      grad.addColorStop(0.55, 'rgba(48, 40, 32, 0.68)');
      grad.addColorStop(0.85, 'rgba(84, 72, 58, 0.36)');
      grad.addColorStop(1, 'rgba(54, 46, 38, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(dec.x, dec.y, dec.radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (dec.kind === 'TRACK') {
      ctx.translate(dec.x, dec.y);
      ctx.rotate(dec.rotation ?? 0);
      const isHeavyTrack = dec.radius >= 13;
      const offsetY = dec.radius;
      const trackW = isHeavyTrack ? 4.4 : 2.6;
      // Outer churned mud highlight ridge
      ctx.fillStyle = state.theme === 'ARID' ? 'rgba(168, 146, 114, 0.18)' : 'rgba(94, 86, 68, 0.16)';
      ctx.fillRect(-5, -offsetY - 1, 10, trackW + 1.8);
      ctx.fillRect(-5, offsetY - trackW - 0.8, 10, trackW + 1.8);
      // Segmented caterpillar cleat impressions / tire lugs
      ctx.fillStyle = 'rgba(20, 17, 13, 0.30)';
      for (const lx of [-4.5, -0.5, 3.5]) {
        ctx.fillRect(lx, -offsetY, 2.4, trackW);
        ctx.fillRect(lx, offsetY - trackW, 2.4, trackW);
      }
    } else {
      const grad = ctx.createRadialGradient(dec.x, dec.y, 2, dec.x, dec.y, dec.radius);
      grad.addColorStop(0, 'rgba(12, 11, 10, 0.74)');
      grad.addColorStop(1, 'rgba(18, 16, 14, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(dec.x, dec.y, dec.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 5c. Battlefield Props (Cars, Containers, Rock Outcrops — viewport culled)
  for (const prop of state.props) {
    const pMargin = Math.max(prop.w, prop.h) + 30;
    if (prop.x < visMinX - pMargin || prop.x > visMaxX + pMargin || prop.y < visMinY - pMargin || prop.y > visMaxY + pMargin) continue;
    renderMapProp(ctx, prop);
  }

  // 5d. Realistic Fallen Casualties & Charred Vehicle Wrecks (viewport culled)
  for (const cas of state.casualties) {
    if (cas.x < visMinX - 60 || cas.x > visMaxX + 60 || cas.y < visMinY - 60 || cas.y > visMaxY + 60) continue;
    if (!isPointVisibleToFriendly(state, cas.x, cas.y)) continue;
    ctx.save();
    ctx.translate(cas.x, cas.y);
    ctx.rotate(cas.rotation);
    if (cas.isVehicle) {
      ctx.scale(1.12, 1.12);
      // Scorch halo & oil leak beneath wreck
      const scorch = ctx.createRadialGradient(0, 0, 4, 0, 0, 38);
      scorch.addColorStop(0, 'rgba(10, 8, 7, 0.88)');
      scorch.addColorStop(0.55, 'rgba(20, 16, 13, 0.56)');
      scorch.addColorStop(1, 'rgba(12, 10, 9, 0)');
      ctx.fillStyle = scorch;
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, Math.PI * 2);
      ctx.fill();

      // Ground shadow + blown-off road tracks
      ctx.fillStyle = 'rgba(0,0,0,0.54)';
      ctx.fillRect(-17, -10, 42, 26);
      ctx.fillStyle = '#141210';
      ctx.fillRect(-18, -14, 12, 3.8);
      ctx.fillRect(6, -14, 12, 3.8);
      ctx.fillRect(-18, 10.2, 12, 3.8);
      ctx.fillRect(6, 10.2, 12, 3.8);
      // Charred hull + warped armor plates
      ctx.fillStyle = '#2A231E';
      ctx.fillRect(-20, -11.5, 40, 23);
      ctx.fillStyle = '#171311';
      ctx.fillRect(-12, -8, 18, 16);
      // Blown turret ring & crooked burnt cannon tube
      ctx.strokeStyle = '#3F352E';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(4, -1);
      ctx.lineTo(22, -6);
      ctx.stroke();
      ctx.fillStyle = '#1F1A17';
      ctx.beginPath();
      ctx.arc(-2, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();
      // Flickering internal fire ember + drifting soot wisp
      const flicker = 0.42 + Math.sin(simTime * 11 + cas.x) * 0.24;
      const fGlow = ctx.createRadialGradient(-2, 0, 1, -2, 0, 12);
      fGlow.addColorStop(0, `rgba(253, 224, 71, ${(flicker * 0.8).toFixed(2)})`);
      fGlow.addColorStop(0.5, `rgba(234, 88, 12, ${flicker.toFixed(2)})`);
      fGlow.addColorStop(1, 'rgba(234, 88, 12, 0)');
      ctx.fillStyle = fGlow;
      ctx.beginPath();
      ctx.arc(-2, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0D0C0B';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-20, -11.5, 40, 23);
    } else {
      ctx.scale(0.76, 0.76);
      // Dark blood pool stain beneath fallen soldier
      ctx.fillStyle = 'rgba(84, 14, 14, 0.58)';
      ctx.beginPath();
      ctx.ellipse(-1, 1, 8.2, 5.4, 0.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.88;
      // Legs & boots splayed organically
      ctx.fillStyle = cas.faction === 'FRIENDLY' ? '#364234' : '#46332D';
      ctx.beginPath();
      ctx.ellipse(-7, -2.5, 3.6, 1.5, -0.2, 0, Math.PI * 2);
      ctx.ellipse(-7.5, 2.5, 3.6, 1.5, 0.3, 0, Math.PI * 2);
      ctx.fill();
      // Torso & plate carrier
      ctx.fillStyle = cas.faction === 'FRIENDLY' ? '#435340' : '#553D36';
      ctx.beginPath();
      ctx.ellipse(-0.5, 0, 4.5, 4.8, 0, 0, Math.PI * 2);
      ctx.fill();
      // Fallen helmet & dropped carbine
      ctx.fillStyle = '#272C2A';
      ctx.beginPath();
      ctx.arc(5.5, 0.5, 3.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#161817';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(1, 5.5);
      ctx.lineTo(10.5, 7.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Photorealistic Buildings (viewport culled)
  for (const b of state.buildings) {
    if (b.x + b.w < visMinX - 60 || b.x > visMaxX + 60 || b.y + b.h < visMinY - 60 || b.y > visMaxY + 60) continue;
    renderBuilding(ctx, b, state);
  }

  // 7. Rally points, Range Indicators, Move Lines & Suppress Zone Reticles
  if (state.selectedBuildingId) {
    const b = state.buildings.find((bld) => bld.id === state.selectedBuildingId && bld.faction === 'FRIENDLY');
    if (b && b.rallyPoint) {
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2, b.y + b.h / 2);
      ctx.lineTo(b.rallyPoint.x, b.rallyPoint.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#10B981';
      ctx.beginPath();
      ctx.arc(b.rallyPoint.x, b.rallyPoint.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  for (const sq of state.squads) {
    if (sq.faction !== 'FRIENDLY' || !state.selectedSquadIds.includes(sq.id)) continue;
    const def = UNIT_DEFS[sq.type];

    ctx.save();
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(sq.x, sq.y, def.attackRange, 0, Math.PI * 2);
    ctx.stroke();
    if (def.minRange) {
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.beginPath();
      ctx.arc(sq.x, sq.y, def.minRange, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (sq.type === 'HMG' && sq.isSetup) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.06)';
      ctx.beginPath();
      ctx.moveTo(sq.x, sq.y);
      ctx.arc(sq.x, sq.y, def.attackRange, sq.facing - 0.55, sq.facing + 0.55);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    if (sq.targetPos) {
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = sq.order === 'ATTACK_MOVE' ? '#F59E0B' : '#3B82F6';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(sq.x, sq.y);
      ctx.lineTo(sq.targetPos.x, sq.targetPos.y);
      for (const wp of sq.waypoints) {
        ctx.lineTo(wp.x, wp.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = sq.order === 'ATTACK_MOVE' ? '#F59E0B' : '#3B82F6';
      ctx.beginPath();
      ctx.arc(sq.targetPos.x, sq.targetPos.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (sq.order === 'SUPPRESS_ZONE' && sq.suppressTarget) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sq.x, sq.y);
      ctx.lineTo(sq.suppressTarget.x, sq.suppressTarget.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.beginPath();
      ctx.arc(sq.suppressTarget.x, sq.suppressTarget.y, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 8. Ground Squads & Armored Vehicles (viewport culled)
  for (const sq of state.squads) {
    if (sq.soldiers.length === 0) continue;
    if (UNIT_DEFS[sq.type].isAircraft) continue;
    if (sq.x < visMinX - 95 || sq.x > visMaxX + 95 || sq.y < visMinY - 95 || sq.y > visMaxY + 95) continue;
    if (sq.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, sq.x, sq.y)) continue;
    const wInfo = sq.type === 'AMPHIB_APC' ? isPointInWaterAndBridge(state, sq.x, sq.y) : null;
    const isSwimming = Boolean(wInfo && wInfo.inWater && !wInfo.onBridge);
    renderSquad(ctx, sq, state.selectedSquadIds.includes(sq.id), simTime, isSwimming);
  }

  // 9. Multi-Cluster Photorealistic Tree Canopies with Wind Rustle & Dappled Sun Shadows (viewport culled)
  for (const fol of state.foliageZones) {
    const fMargin = fol.radius + 38;
    if (fol.x < visMinX - fMargin || fol.x > visMaxX + fMargin || fol.y < visMinY - fMargin || fol.y > visMaxY + fMargin) continue;
    const unitInside = state.squads.some(
      (sq) => sq.faction === 'FRIENDLY' && !UNIT_DEFS[sq.type].isAircraft && Math.hypot(sq.x - fol.x, sq.y - fol.y) < fol.radius + 15
    );
    const windX = Math.sin(simTime * 1.35 + fol.x * 0.015) * 2.2;
    const windY = Math.cos(simTime * 1.1 + fol.y * 0.015) * 1.4;
    ctx.save();

    // Soft dappled multi-layer SE sun shadow
    const shGrad = ctx.createRadialGradient(
      fol.x + 14 + windX * 0.5,
      fol.y + 16 + windY * 0.5,
      fol.radius * 0.25,
      fol.x + 14 + windX * 0.5,
      fol.y + 16 + windY * 0.5,
      fol.radius * 1.05
    );
    shGrad.addColorStop(0, 'rgba(6, 10, 4, 0.42)');
    shGrad.addColorStop(0.7, 'rgba(6, 10, 4, 0.22)');
    shGrad.addColorStop(1, 'rgba(6, 10, 4, 0)');
    ctx.fillStyle = shGrad;
    ctx.beginPath();
    ctx.arc(fol.x + 14 + windX * 0.5, fol.y + 16 + windY * 0.5, fol.radius * 1.05, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = unitInside ? 0.42 : 0.96;

    // Gnarled trunk & primary branches
    ctx.strokeStyle = '#291E15';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(fol.x, fol.y);
    ctx.lineTo(fol.x - fol.radius * 0.45 + windX * 0.4, fol.y - fol.radius * 0.25 + windY * 0.4);
    ctx.moveTo(fol.x, fol.y);
    ctx.lineTo(fol.x + fol.radius * 0.46 + windX * 0.4, fol.y + fol.radius * 0.24 + windY * 0.4);
    ctx.moveTo(fol.x, fol.y);
    ctx.lineTo(fol.x + fol.radius * 0.08 + windX * 0.4, fol.y - fol.radius * 0.5 + windY * 0.4);
    ctx.stroke();

    // Deep shaded understory
    ctx.fillStyle = palette.foliageDark;
    drawOrganicCanopy(ctx, fol.x + 2.5 + windX * 0.7, fol.y + 2.5 + windY * 0.7, fol.radius * 0.94, 12, 0.19);
    ctx.fill();

    // Mid foliage crown
    ctx.fillStyle = palette.foliageMid;
    drawOrganicCanopy(ctx, fol.x - 1 + windX, fol.y - 1 + windY, fol.radius * 0.80, 11, 0.22);
    ctx.fill();

    // Overlapping sunlit NW leaf sub-clusters
    for (let c = 0; c < 4; c++) {
      const ca = c * 1.55 + fol.x * 0.03;
      const dist = c === 0 ? 0.08 : 0.34;
      const cwX = Math.sin(simTime * (1.5 + c * 0.2) + fol.x * 0.02 + c) * 1.4;
      const cwY = Math.cos(simTime * (1.2 + c * 0.2) + fol.y * 0.02 + c) * 1.0;
      const cx = fol.x + Math.cos(ca) * fol.radius * dist - fol.radius * 0.12 + windX + cwX;
      const cy = fol.y + Math.sin(ca) * fol.radius * dist - fol.radius * 0.12 + windY + cwY;
      ctx.fillStyle = c % 2 === 0 ? palette.foliageLight : palette.foliageMid;
      drawOrganicCanopy(ctx, cx, cy, fol.radius * (c === 0 ? 0.44 : 0.32), 8, 0.24);
      ctx.fill();
    }

    // Fine sunlit leaf highlight flecks on top NW canopy
    ctx.fillStyle = 'rgba(210, 232, 165, 0.16)';
    for (let s = 0; s < 5; s++) {
      const sa = s * 1.2 + fol.y * 0.04;
      const sx = fol.x - fol.radius * 0.18 + Math.cos(sa) * fol.radius * 0.28 + windX * 1.2;
      const sy = fol.y - fol.radius * 0.18 + Math.sin(sa) * fol.radius * 0.28 + windY * 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, fol.radius * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // 10. Ballistic Projectiles, Tank APFSDS Sabot, 20/25/30mm Autocannon, Missiles, & Artillery Arcs (viewport culled)
  for (const p of state.projectiles) {
    const minPx = Math.min(p.x, p.targetX);
    const maxPx = Math.max(p.x, p.targetX);
    const minPy = Math.min(p.y, p.targetY);
    const maxPy = Math.max(p.y, p.targetY);
    if (maxPx < visMinX - 110 || minPx > visMaxX + 110 || maxPy < visMinY - 120 || minPy > visMaxY + 110) continue;
    if (p.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, p.x, p.y)) continue;
    ctx.save();
    const nx = p.vx / p.speed;
    const ny = p.vy / p.speed;
    const flyAngle = Math.atan2(ny, nx);

    if (
      p.kind === 'MORTAR_HE' ||
      p.kind === 'FRAG' ||
      p.kind === 'GRENADE_40MM' ||
      p.kind === 'MLRS_ROCKET' ||
      p.kind === 'HOWITZER_155' ||
      p.kind === 'JAVELIN'
    ) {
      const tArc = Math.min(1, p.progress / p.totalDist);
      const arc = Math.sin(tArc * Math.PI);
      const altScale = 1 + arc * 0.28;
      const arcHeight =
        p.kind === 'JAVELIN'
          ? 84
          : p.kind === 'MLRS_ROCKET'
          ? 74
          : p.kind === 'HOWITZER_155'
          ? 68
          : p.kind === 'MORTAR_HE'
          ? 46
          : p.kind === 'GRENADE_40MM'
          ? 30
          : 25;

      const pxElev = p.x;
      const pyElev = p.y - arc * arcHeight;

      // Ground shadow shifts & softens dynamically with projectile altitude
      ctx.fillStyle = `rgba(0,0,0,${(0.44 - arc * 0.20).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(
        p.x + 4 + arc * 19,
        p.y + 4 + arc * 22,
        Math.max(1.6, 4.0 - arc * 1.1),
        Math.max(1.1, 2.5 - arc * 0.7),
        flyAngle,
        0,
        Math.PI * 2
      );
      ctx.fill();

      if (p.kind === 'JAVELIN') {
        // FGM-148 Javelin Top-Attack Profile: steep climb -> lofted apex -> steep terminal dive
        const pitchOffset =
          tArc < 0.35
            ? -0.45 * (1 - tArc / 0.35)
            : (tArc - 0.42) * 1.08;
        const plumeFlicker = 0.85 + Math.sin(simTime * 72 + p.progress * 0.2) * 0.22;

        // Tapered smoky propellant ribbon curved along ascent
        const smokeGrad = ctx.createLinearGradient(
          pxElev - nx * 5,
          pyElev - ny * 5,
          pxElev - nx * 62,
          pyElev - ny * 62 + arc * 22
        );
        smokeGrad.addColorStop(0, 'rgba(248, 250, 252, 0.92)');
        smokeGrad.addColorStop(0.35, 'rgba(203, 213, 225, 0.56)');
        smokeGrad.addColorStop(1, 'rgba(203, 213, 225, 0)');
        ctx.strokeStyle = smokeGrad;
        ctx.lineWidth = 4.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pxElev - nx * 5, pyElev - ny * 5);
        ctx.quadraticCurveTo(
          pxElev - nx * 30,
          pyElev - ny * 30 + arc * 7,
          pxElev - nx * 62,
          pyElev - ny * 62 + arc * 22
        );
        ctx.stroke();

        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(flyAngle + pitchOffset);
        ctx.scale(altScale, altScale);

        // Exhaust plume + Mach shock-diamond flame
        const jGlow = ctx.createRadialGradient(-9.5, 0, 0.5, -10.5, 0, 7.5 * plumeFlicker);
        jGlow.addColorStop(0, '#FFFFFF');
        jGlow.addColorStop(0.35, '#FEF08A');
        jGlow.addColorStop(0.7, 'rgba(249, 115, 22, 0.72)');
        jGlow.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = jGlow;
        ctx.beginPath();
        ctx.ellipse(-10.5, 0, 7.5 * plumeFlicker, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(-7.2, 0);
        ctx.lineTo(-12.2 * plumeFlicker, -1.2);
        ctx.lineTo(-12.2 * plumeFlicker, 1.2);
        ctx.closePath();
        ctx.fill();

        // Cruciform tail & midbody folding wings
        ctx.fillStyle = '#475569';
        ctx.fillRect(-6.2, -3.4, 2.0, 6.8);
        ctx.fillRect(-0.5, -2.9, 1.8, 5.8);
        // Missile airframe + yellow tandem HEAT band + IR seeker glass dome
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(-7.2, -1.7, 13.8, 3.4);
        ctx.fillStyle = '#EAB308';
        ctx.fillRect(3.2, -1.6, 2.6, 3.2);
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(6.6, 0, 1.65, -Math.PI / 2, Math.PI / 2);
        ctx.fill();
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(6.9, -0.7, 1.1, 1.4);
        ctx.restore();
      } else if (p.kind === 'MLRS_ROCKET') {
        const plumeFlicker = 0.85 + Math.sin(simTime * 66 + p.progress * 0.18) * 0.24;
        const contrail = ctx.createLinearGradient(
          pxElev - nx * 4,
          pyElev - ny * 4,
          pxElev - nx * 64,
          pyElev - ny * 64 + arc * 19
        );
        contrail.addColorStop(0, 'rgba(254, 249, 195, 0.88)');
        contrail.addColorStop(0.28, 'rgba(226, 232, 240, 0.62)');
        contrail.addColorStop(1, 'rgba(148, 163, 184, 0)');
        ctx.strokeStyle = contrail;
        ctx.lineWidth = 5.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pxElev - nx * 4, pyElev - ny * 4);
        ctx.quadraticCurveTo(
          pxElev - nx * 32,
          pyElev - ny * 32 + arc * 7,
          pxElev - nx * 64,
          pyElev - ny * 64 + arc * 19
        );
        ctx.stroke();

        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(flyAngle + (tArc - 0.5) * 0.48);
        ctx.scale(altScale, altScale);

        // Multi-stage shock-diamond rocket motor flame
        const rGlow = ctx.createRadialGradient(-9.5, 0, 0.6, -11, 0, 8.2 * plumeFlicker);
        rGlow.addColorStop(0, '#FFFFFF');
        rGlow.addColorStop(0.35, '#FDE047');
        rGlow.addColorStop(0.68, 'rgba(249, 115, 22, 0.84)');
        rGlow.addColorStop(1, 'rgba(234, 88, 12, 0)');
        ctx.fillStyle = rGlow;
        ctx.beginPath();
        ctx.ellipse(-11, 0, 8.2 * plumeFlicker, 3.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-10.5, -0.9, 3.5, 1.8);

        // 227mm GMLRS Body, Fins & Nose Cone
        ctx.fillStyle = '#334155';
        ctx.fillRect(-7.5, -3.5, 2.2, 7.0);
        ctx.fillStyle = '#475569';
        ctx.fillRect(-7.5, -2.0, 14.5, 4.0);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(4.5, -1.7, 2.6, 3.4);
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.moveTo(9.4, 0);
        ctx.lineTo(6.8, -1.8);
        ctx.lineTo(6.8, 1.8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = `rgba(249, 115, 22, ${(0.22 + tArc * 0.36).toFixed(2)})`;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(p.targetX, p.targetY, p.splashRadius * (0.55 - tArc * 0.16), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (p.kind === 'HOWITZER_155') {
        const hGrad = ctx.createLinearGradient(
          pxElev - nx * 4,
          pyElev - ny * 4,
          pxElev - nx * 42,
          pyElev - ny * 42 + arc * 15
        );
        hGrad.addColorStop(0, 'rgba(253, 224, 71, 0.72)');
        hGrad.addColorStop(0.35, 'rgba(226, 232, 240, 0.38)');
        hGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.strokeStyle = hGrad;
        ctx.lineWidth = 4.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pxElev - nx * 4, pyElev - ny * 4);
        ctx.lineTo(pxElev - nx * 42, pyElev - ny * 42 + arc * 15);
        ctx.stroke();

        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(flyAngle + (tArc - 0.5) * 0.56);
        ctx.scale(altScale, altScale);
        // Incandescent base-bleed glow at shell base
        const bGlow = ctx.createRadialGradient(-7, 0, 0.4, -7, 0, 4.4);
        bGlow.addColorStop(0, '#FEF08A');
        bGlow.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = bGlow;
        ctx.beginPath();
        ctx.arc(-7, 0, 4.4, 0, Math.PI * 2);
        ctx.fill();
        // M795 Olive Projectile Body + Copper Driving Band + Brass Ogive Fuze
        ctx.fillStyle = '#4E5B3C';
        ctx.beginPath();
        ctx.ellipse(0, 0, 6.8, 2.75, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#D97706';
        ctx.fillRect(-3.2, -2.6, 1.5, 5.2);
        ctx.fillStyle = '#EAB308';
        ctx.fillRect(3.2, -1.6, 2.2, 3.2);
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.moveTo(7.8, 0);
        ctx.lineTo(4.8, -1.3);
        ctx.lineTo(4.8, 1.3);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = `rgba(239, 68, 68, ${(0.24 + tArc * 0.36).toFixed(2)})`;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(p.targetX, p.targetY, p.splashRadius * (0.58 - tArc * 0.16), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (p.kind === 'MORTAR_HE') {
        const mGrad = ctx.createLinearGradient(
          pxElev - nx * 3,
          pyElev - ny * 3,
          pxElev - nx * 24,
          pyElev - ny * 24 + arc * 9
        );
        mGrad.addColorStop(0, 'rgba(226, 232, 240, 0.45)');
        mGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.strokeStyle = mGrad;
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pxElev - nx * 3, pyElev - ny * 3);
        ctx.lineTo(pxElev - nx * 24, pyElev - ny * 24 + arc * 9);
        ctx.stroke();

        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(flyAngle + (tArc - 0.5) * 0.64);
        ctx.scale(altScale, altScale);
        ctx.fillStyle = '#94A3B8';
        ctx.fillRect(-5.6, -2.5, 2.2, 5.0);
        ctx.fillStyle = '#576148';
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.7, 2.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(2.1, -1.2, 2.2, 2.4);
        ctx.restore();

        ctx.strokeStyle = `rgba(239, 68, 68, ${(0.22 + tArc * 0.28).toFixed(2)})`;
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(p.targetX, p.targetY, p.splashRadius * (0.52 - tArc * 0.14), 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'GRENADE_40MM') {
        const gGrad = ctx.createLinearGradient(pxElev, pyElev, pxElev - nx * 18, pyElev - ny * 18 + arc * 6);
        gGrad.addColorStop(0, 'rgba(241, 245, 249, 0.38)');
        gGrad.addColorStop(1, 'rgba(241, 245, 249, 0)');
        ctx.strokeStyle = gGrad;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(pxElev, pyElev);
        ctx.lineTo(pxElev - nx * 18, pyElev - ny * 18 + arc * 6);
        ctx.stroke();

        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(flyAngle + (tArc - 0.5) * 0.35);
        ctx.scale(altScale, altScale);
        ctx.fillStyle = '#475569';
        ctx.fillRect(-3.6, -1.7, 3.0, 3.4);
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.ellipse(1.0, 0, 2.6, 1.75, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        // Spinning M67 Fragmentation Grenade with Spoon & Safety Glint
        ctx.save();
        ctx.translate(pxElev, pyElev);
        ctx.rotate(tArc * 18);
        ctx.scale(altScale, altScale);
        ctx.fillStyle = '#3F4F2D';
        ctx.beginPath();
        ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(1.2, -2.1, 1.1, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#A3E635';
        ctx.fillRect(-1.5, -1.4, 3.0, 1.1);
        ctx.restore();
      }
    } else if (p.kind === 'SHOTGUN') {
      const px = -ny;
      const py = nx;
      // Subtle shotgun gunpowder wad & smoke puff
      const wadGrad = ctx.createRadialGradient(p.x - nx * 8, p.y - ny * 8, 1, p.x - nx * 8, p.y - ny * 8, 6);
      wadGrad.addColorStop(0, 'rgba(226, 232, 240, 0.34)');
      wadGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
      ctx.fillStyle = wadGrad;
      ctx.beginPath();
      ctx.arc(p.x - nx * 8, p.y - ny * 8, 6, 0, Math.PI * 2);
      ctx.fill();

      for (const spread of [-5.2, -3.1, -1.0, 1.0, 3.1, 5.2]) {
        const sx = p.x + px * spread;
        const sy = p.y + py * spread;
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(p.x - nx * 12 + px * spread * 0.3, p.y - ny * 12 + py * spread * 0.3);
        ctx.stroke();
        ctx.fillStyle = '#FFFBEB';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (p.kind === 'HELLFIRE') {
      const plumeFlicker = 0.85 + Math.sin(simTime * 70 + p.progress * 0.2) * 0.22;
      const hfGrad = ctx.createLinearGradient(p.x - nx * 5, p.y - ny * 5, p.x - nx * 56, p.y - ny * 56);
      hfGrad.addColorStop(0, 'rgba(248, 250, 252, 0.88)');
      hfGrad.addColorStop(0.5, 'rgba(203, 213, 225, 0.44)');
      hfGrad.addColorStop(1, 'rgba(203, 213, 225, 0)');
      ctx.strokeStyle = hfGrad;
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x - nx * 5, p.y - ny * 5);
      ctx.lineTo(p.x - nx * 56, p.y - ny * 56);
      ctx.stroke();
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(flyAngle);
      const hGlow = ctx.createRadialGradient(-9, 0, 0.5, -10, 0, 6.8 * plumeFlicker);
      hGlow.addColorStop(0, '#FFFFFF');
      hGlow.addColorStop(0.4, '#FEF08A');
      hGlow.addColorStop(0.75, 'rgba(249, 115, 22, 0.72)');
      hGlow.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = hGlow;
      ctx.beginPath();
      ctx.ellipse(-10, 0, 6.8 * plumeFlicker, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#475569';
      ctx.fillRect(-6, -3.1, 1.8, 6.2);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-6.5, -1.6, 13.5, 3.2);
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(3.4, -1.4, 2.8, 2.8);
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(6.6, -0.7, 1.1, 1.4);
      ctx.restore();
    } else if (p.kind === 'TANK_SHELL') {
      // 120mm APFSDS Tungsten Penetrator Dart + Ionized Plasma Wake + Double Mach Cones
      const trGrad = ctx.createLinearGradient(p.x, p.y, p.x - nx * 52, p.y - ny * 52);
      trGrad.addColorStop(0, 'rgba(255, 251, 235, 0.96)');
      trGrad.addColorStop(0.32, 'rgba(253, 186, 116, 0.72)');
      trGrad.addColorStop(0.75, 'rgba(226, 232, 240, 0.28)');
      trGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
      ctx.strokeStyle = trGrad;
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - nx * 52, p.y - ny * 52);
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - nx * 26, p.y - ny * 26);
      ctx.stroke();

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(flyAngle);
      // Primary & secondary supersonic Mach shock cones
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.58)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(-7, -7.2);
      ctx.lineTo(8.5, 0);
      ctx.lineTo(-7, 7.2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.35)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(-12, -5.2);
      ctx.lineTo(1, 0);
      ctx.lineTo(-12, 5.2);
      ctx.stroke();
      // APFSDS Fin-stabilized dart silhouette
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.moveTo(9.0, 0);
      ctx.lineTo(-4.5, -1.7);
      ctx.lineTo(-6.2, -2.8);
      ctx.lineTo(-5.0, 0);
      ctx.lineTo(-6.2, 2.8);
      ctx.lineTo(-4.5, 1.7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      const isAuto = p.kind === 'AUTOCANNON' || p.kind === 'CHAINGUN';
      const isCram = p.kind === 'CRAM_20MM';
      const len =
        p.kind === 'SNIPER'
          ? 34
          : isCram
          ? 34
          : isAuto
          ? 30
          : p.kind === 'TRACER_MG'
          ? 24
          : p.kind === 'ROCKET'
          ? 24
          : 15;
      if (p.kind === 'ROCKET') {
        const plumeFlicker = 0.85 + Math.sin(simTime * 68 + p.progress * 0.2) * 0.22;
        const rSmoke = ctx.createLinearGradient(p.x - nx * 6, p.y - ny * 6, p.x - nx * 50, p.y - ny * 50);
        rSmoke.addColorStop(0, 'rgba(241, 245, 249, 0.72)');
        rSmoke.addColorStop(1, 'rgba(203, 213, 225, 0)');
        ctx.strokeStyle = rSmoke;
        ctx.lineWidth = 4.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x - nx * 6, p.y - ny * 6);
        ctx.lineTo(p.x - nx * 50, p.y - ny * 50);
        ctx.stroke();

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(flyAngle);
        const rFlame = ctx.createRadialGradient(-6, 0, 0.5, -7, 0, 5.5 * plumeFlicker);
        rFlame.addColorStop(0, '#FFFFFF');
        rFlame.addColorStop(0.45, '#FB923C');
        rFlame.addColorStop(1, 'rgba(234, 88, 12, 0)');
        ctx.fillStyle = rFlame;
        ctx.beginPath();
        ctx.ellipse(-7, 0, 5.5 * plumeFlicker, 2.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3F4D32';
        ctx.fillRect(-4.5, -1.4, 8.2, 2.8);
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.moveTo(5.8, 0);
        ctx.lineTo(3.4, -1.5);
        ctx.lineTo(3.4, 1.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        if (p.kind === 'SNIPER') {
          const vTrail = ctx.createLinearGradient(p.x, p.y, p.x - nx * 54, p.y - ny * 54);
          vTrail.addColorStop(0, 'rgba(241, 245, 249, 0.58)');
          vTrail.addColorStop(1, 'rgba(241, 245, 249, 0)');
          ctx.strokeStyle = vTrail;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - nx * 54, p.y - ny * 54);
          ctx.stroke();

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(flyAngle);
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.36)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(-5, -3.8);
          ctx.lineTo(3.5, 0);
          ctx.lineTo(-5, 3.8);
          ctx.stroke();
          ctx.restore();
        }

        // Tapered incandescent tracer halo
        const tGrad = ctx.createLinearGradient(p.x, p.y, p.x - nx * len, p.y - ny * len);
        const glowColor = isCram
          ? p.faction === 'FRIENDLY'
            ? 'rgba(125, 211, 252, 0.92)'
            : 'rgba(253, 164, 175, 0.92)'
          : p.kind === 'SNIPER'
          ? 'rgba(226, 232, 240, 0.72)'
          : isAuto
          ? p.faction === 'FRIENDLY'
            ? 'rgba(251, 191, 36, 0.85)'
            : 'rgba(251, 113, 133, 0.85)'
          : p.faction === 'FRIENDLY'
          ? 'rgba(250, 204, 21, 0.70)'
          : 'rgba(244, 63, 94, 0.70)';
        tGrad.addColorStop(0, glowColor);
        tGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.strokeStyle = tGrad;
        ctx.lineWidth = isCram ? 4.4 : isAuto ? 4.0 : p.kind === 'TRACER_MG' ? 3.4 : 2.3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - nx * len, p.y - ny * len);
        ctx.stroke();

        // White-hot tracer phosphor core
        ctx.strokeStyle = '#FFFBEB';
        ctx.lineWidth = isAuto || isCram ? 1.85 : 1.05;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - nx * (len * 0.56), p.y - ny * (len * 0.56));
        ctx.stroke();

        // Pointed copper/brass bullet nose
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(flyAngle);
        ctx.fillStyle = isAuto || isCram ? '#F59E0B' : '#FDE68A';
        ctx.beginPath();
        ctx.moveTo(isAuto || isCram ? 4.2 : 2.6, 0);
        ctx.lineTo(-1.2, isAuto || isCram ? -1.4 : -0.85);
        ctx.lineTo(-1.2, isAuto || isCram ? 1.4 : 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 11. Billowing Animated Volumetric Smoke Clouds with Ground Shadows (viewport culled)
  for (const smk of state.smokeClouds) {
    const smMargin = smk.radius * 1.45 + 25;
    if (smk.x < visMinX - smMargin || smk.x > visMaxX + smMargin || smk.y < visMinY - smMargin || smk.y > visMaxY + smMargin) continue;
    const fade = Math.min(1, smk.remainingTime / 2.5);
    ctx.save();
    ctx.globalAlpha = 0.24 * fade;
    const shGrad = ctx.createRadialGradient(
      smk.x + 12,
      smk.y + 14,
      smk.radius * 0.2,
      smk.x + 12,
      smk.y + 14,
      smk.radius * 1.1
    );
    shGrad.addColorStop(0, 'rgba(10, 12, 14, 0.75)');
    shGrad.addColorStop(1, 'rgba(10, 12, 14, 0)');
    ctx.fillStyle = shGrad;
    ctx.beginPath();
    ctx.arc(smk.x + 12, smk.y + 14, smk.radius * 1.1, 0, Math.PI * 2);
    ctx.fill();

    for (let lobe = 0; lobe < 5; lobe++) {
      const ang = simTime * (0.28 + lobe * 0.08) + lobe * 1.25 + smk.x * 0.01;
      const distOff = smk.radius * (lobe === 0 ? 0.06 : 0.30);
      const lx = smk.x + Math.cos(ang) * distOff;
      const ly = smk.y + Math.sin(ang) * distOff;
      const lr = smk.radius * (lobe === 0 ? 0.90 : 0.64);
      ctx.globalAlpha = (lobe === 0 ? 0.80 : 0.52) * fade;
      const grad = ctx.createRadialGradient(lx - lr * 0.22, ly - lr * 0.22, lr * 0.1, lx, ly, lr);
      grad.addColorStop(0, '#F8FAFC');
      grad.addColorStop(0.45, '#CBD5E1');
      grad.addColorStop(0.80, '#64748B');
      grad.addColorStop(1, 'rgba(100, 116, 139, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 11a. Helicopter Rotor Downwash Dust & Water Spray Rings (projected on ground beneath hovering aircraft)
  for (const sq of state.squads) {
    if (sq.soldiers.length === 0 || sq.type !== 'HELI') continue;
    if (sq.x < visMinX - 95 || sq.x > visMaxX + 95 || sq.y < visMinY - 95 || sq.y > visMaxY + 95) continue;
    if (sq.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, sq.x, sq.y)) continue;
    const wInfo = isPointInWaterAndBridge(state, sq.x, sq.y);
    const overWater = wInfo.inWater && !wInfo.onBridge;
    ctx.save();
    for (let ring = 0; ring < 2; ring++) {
      const phase = ((simTime * 1.45 + ring * 0.5 + sq.x * 0.004) % 1);
      const rad = 18 + phase * 32;
      const alpha = (1 - phase) * (overWater ? 0.36 : 0.22);
      ctx.strokeStyle = overWater
        ? `rgba(224, 242, 254, ${alpha.toFixed(2)})`
        : state.theme === 'ARID'
        ? `rgba(214, 194, 158, ${alpha.toFixed(2)})`
        : `rgba(176, 166, 146, ${alpha.toFixed(2)})`;
      ctx.lineWidth = 2.6 * (1 - phase * 0.5);
      ctx.beginPath();
      ctx.ellipse(sq.x, sq.y + 4, rad, rad * 0.78, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 11b. Airborne Gunships & Helicopters (rendered above ground canopy & smoke, viewport culled)
  for (const sq of state.squads) {
    if (sq.soldiers.length === 0) continue;
    if (!UNIT_DEFS[sq.type].isAircraft) continue;
    if (sq.x < visMinX - 95 || sq.x > visMaxX + 95 || sq.y < visMinY - 95 || sq.y > visMaxY + 95) continue;
    if (sq.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, sq.x, sq.y)) continue;
    renderSquad(ctx, sq, state.selectedSquadIds.includes(sq.id), simTime);
  }

  // 12. Volumetric Multi-Stage Explosions, Starburst Flashes, Soot Crowns & Ground Illumination (viewport culled)
  for (const exp of state.explosions) {
    const eMargin = exp.radius * 3 + 30;
    if (exp.x < visMinX - eMargin || exp.x > visMaxX + eMargin || exp.y < visMinY - eMargin || exp.y > visMaxY + eMargin) continue;
    const t = Math.min(1, exp.age / exp.maxAge);
    ctx.save();
    if (exp.kind === 'SMOKE_POP') {
      ctx.globalAlpha = (1 - t) * 0.82;
      for (let i = 0; i < 5; i++) {
        const ang = i * 1.25 + exp.x * 0.02;
        const ox = Math.cos(ang) * exp.radius * 0.36 * t;
        const oy = Math.sin(ang) * exp.radius * 0.36 * t;
        const lr = exp.radius * (0.36 + t * 0.78);
        const sPop = ctx.createRadialGradient(exp.x + ox, exp.y + oy, 2, exp.x + ox, exp.y + oy, lr);
        sPop.addColorStop(0, '#F8FAFC');
        sPop.addColorStop(0.55, '#94A3B8');
        sPop.addColorStop(1, 'rgba(148, 163, 184, 0)');
        ctx.fillStyle = sPop;
        ctx.beginPath();
        ctx.arc(exp.x + ox, exp.y + oy, lr, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const r = exp.radius * (0.28 + t * 0.90);
      const fireAlpha = Math.max(0, 1 - t * 1.32);
      const smokeAlpha = Math.sin(Math.min(1, t) * Math.PI) * 0.84;

      // 1. Expanding ground dust blast skirt
      ctx.globalAlpha = (1 - t) * 0.62;
      const dustGrad = ctx.createRadialGradient(exp.x, exp.y, r * 0.3, exp.x, exp.y, r * 1.55);
      dustGrad.addColorStop(0, 'rgba(84, 72, 58, 0)');
      dustGrad.addColorStop(0.6, state.theme === 'ARID' ? 'rgba(182, 158, 122, 0.56)' : 'rgba(118, 108, 94, 0.52)');
      dustGrad.addColorStop(1, 'rgba(84, 72, 58, 0)');
      ctx.fillStyle = dustGrad;
      ctx.beginPath();
      ctx.arc(exp.x, exp.y, r * 1.55, 0, Math.PI * 2);
      ctx.fill();

      // 2. Warm thermal HDR ground light bloom (PointLight2D additive bounce)
      if (fireAlpha > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fireAlpha * 0.85;
        const glow = ctx.createRadialGradient(exp.x, exp.y, 4, exp.x, exp.y, r * 2.7);
        glow.addColorStop(0, 'rgba(254, 240, 138, 0.65)');
        glow.addColorStop(0.4, 'rgba(249, 115, 22, 0.36)');
        glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(exp.x, exp.y, r * 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. Blinding initial detonation flash starburst (t < 0.2)
      if (t < 0.22) {
        const stAlpha = (1 - t / 0.22) * 0.92;
        ctx.globalAlpha = stAlpha;
        ctx.fillStyle = '#FFFFFF';
        const spike = exp.radius * (1.25 - t * 2.0);
        ctx.beginPath();
        for (let pt = 0; pt < 8; pt++) {
          const a = (pt * Math.PI) / 4;
          const rad = pt % 2 === 0 ? spike : spike * 0.26;
          if (pt === 0) ctx.moveTo(exp.x + Math.cos(a) * rad, exp.y + Math.sin(a) * rad);
          else ctx.lineTo(exp.x + Math.cos(a) * rad, exp.y + Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
      }

      // 4. Turbulent billowing soot/smoke crown with warm fire underlighting
      if (smokeAlpha > 0.02) {
        for (let lobe = 0; lobe < 6; lobe++) {
          const la = lobe * 1.047 + (exp.x + exp.y) * 0.03;
          const distR = r * (0.14 + t * 0.52);
          const lx = exp.x + Math.cos(la) * distR;
          const ly = exp.y + Math.sin(la) * distR - t * 18;
          const lr = r * (0.58 + (lobe % 2) * 0.20);
          ctx.globalAlpha = smokeAlpha * (lobe === 0 ? 0.88 : 0.66);
          const sGrad = ctx.createRadialGradient(lx - lr * 0.2, ly - lr * 0.2, lr * 0.1, lx, ly, lr);
          sGrad.addColorStop(0, t < 0.4 ? '#6B5344' : '#44403C');
          sGrad.addColorStop(0.6, '#1C1917');
          sGrad.addColorStop(1, 'rgba(28, 25, 23, 0)');
          ctx.fillStyle = sGrad;
          ctx.beginPath();
          ctx.arc(lx, ly, lr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Multi-lobe incandescent fireball core
      if (fireAlpha > 0.02) {
        for (let f = 0; f < 4; f++) {
          const fa = f * 1.57 + exp.x * 0.05;
          const fx = exp.x + Math.cos(fa) * r * 0.2 * t;
          const fy = exp.y + Math.sin(fa) * r * 0.2 * t - t * 7;
          const fr = r * (0.86 - f * 0.11);
          ctx.globalAlpha = fireAlpha * (1 - f * 0.16);
          const grad = ctx.createRadialGradient(fx, fy, 1, fx, fy, fr);
          grad.addColorStop(0, '#FFFFFF');
          grad.addColorStop(0.24, '#FEF08A');
          grad.addColorStop(0.55, '#F97316');
          grad.addColorStop(0.84, 'rgba(185, 28, 28, 0.76)');
          grad.addColorStop(1, 'rgba(153, 27, 27, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(fx, fy, fr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6. Ejecting radial glowing spark & ember rays
      if (t < 0.8) {
        const rayAlpha = (1 - t / 0.8) * 0.9;
        ctx.globalAlpha = rayAlpha;
        ctx.lineCap = 'round';
        const rayCount = exp.kind === 'VEHICLE' ? 12 : 8;
        for (let ri = 0; ri < rayCount; ri++) {
          const ra = (ri / rayCount) * Math.PI * 2 + (exp.x % 7) * 0.4;
          const innerR = exp.radius * (0.24 + t * 1.05);
          const outerR = innerR + 8 + (ri % 3) * 5;
          ctx.strokeStyle = ri % 2 === 0 ? '#FEF08A' : '#FB923C';
          ctx.lineWidth = 1.8 * (1 - t * 0.7);
          ctx.beginPath();
          ctx.moveTo(exp.x + Math.cos(ra) * innerR, exp.y + Math.sin(ra) * innerR);
          ctx.lineTo(exp.x + Math.cos(ra) * outerR, exp.y + Math.sin(ra) * outerR);
          ctx.stroke();
        }
      }

      // 7. Double Concussion Overpressure Shockwave Rings
      if (t < 0.74) {
        const swAlpha = (1 - t / 0.74) * 0.54;
        ctx.globalAlpha = swAlpha;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
        ctx.lineWidth = 2.2 * (1 - t);
        ctx.beginPath();
        ctx.arc(exp.x, exp.y, exp.radius * (0.35 + t * 1.75), 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(254, 215, 170, 0.48)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(exp.x, exp.y, exp.radius * (0.2 + t * 1.22), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 12b. Dust Puffs, Ricochet Spark Streaks, Bouncing Brass Casings, Shrapnel Debris, Water Geysers & Smoke Wisps (viewport culled)
  for (const imp of state.impacts) {
    if (imp.x < visMinX - 45 || imp.x > visMaxX + 45 || imp.y < visMinY - 45 || imp.y > visMaxY + 45) continue;
    const t = Math.min(1, imp.age / imp.maxAge);
    const sz = imp.size ?? 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);
    if (imp.kind === 'WATER_SPLASH') {
      ctx.globalAlpha = Math.max(0, (1 - t) * 0.86);
      // Expanding triple concentric water ripples
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.88)';
      ctx.lineWidth = 1.9 * (1 - t * 0.55);
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, (4 + t * 24) * sz, 0, Math.PI * 2);
      ctx.stroke();
      if (t < 0.75) {
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.58)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(imp.x, imp.y, (2 + t * 13) * sz, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Ballistic whitewater spray column droplets
      const arcZ = Math.sin(t * Math.PI) * 14 * sz;
      ctx.fillStyle = 'rgba(240, 249, 255, 0.94)';
      ctx.beginPath();
      ctx.arc(imp.x + imp.vx * t * 0.25, imp.y - arcZ, 2.3 * sz * (1 - t * 0.35), 0, Math.PI * 2);
      ctx.arc(imp.x - imp.vx * t * 0.16, imp.y - arcZ * 0.7, 1.5 * sz * (1 - t * 0.4), 0, Math.PI * 2);
      ctx.arc(imp.x + 1.5, imp.y - arcZ * 1.15, 1.4 * sz * (1 - t * 0.45), 0, Math.PI * 2);
      ctx.fill();
    } else if (imp.kind === 'SPARK') {
      // Velocity-aligned incandescent ricochet streak with hot tip
      const tailX = imp.x - imp.vx * 0.095;
      const tailY = imp.y - imp.vy * 0.095;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(249, 115, 22, 0.88)';
      ctx.lineWidth = 2.6 * sz * (1 - t * 0.35);
      ctx.beginPath();
      ctx.moveTo(imp.x, imp.y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();
      ctx.strokeStyle = '#FFFBEB';
      ctx.lineWidth = 1.25 * sz;
      ctx.beginPath();
      ctx.moveTo(imp.x, imp.y);
      ctx.lineTo(imp.x - imp.vx * 0.048, imp.y - imp.vy * 0.048);
      ctx.stroke();
    } else if (imp.kind === 'CASING') {
      const bounce = Math.abs(Math.sin(t * Math.PI * 2.4)) * 3.8 * (1 - t);
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(imp.x - 0.8, imp.y + 1.1, 2.3 * sz, 1.0 * sz);
      ctx.translate(imp.x, imp.y - bounce);
      ctx.rotate((imp.rot ?? 0) + t * 18);
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(-1.3 * sz, -0.5 * sz, 2.6 * sz, 1.0 * sz);
      ctx.fillStyle = '#FEF9C3';
      ctx.fillRect(-0.8 * sz, -0.4 * sz, 1.2 * sz, 0.4 * sz);
    } else if (imp.kind === 'DEBRIS') {
      // Spinning jagged concrete/metal shrapnel chunk with parabolic flight & ground shadow
      const lift = Math.sin(t * Math.PI) * 9.5 * sz;
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(imp.x + 2, imp.y + 2, 2.6 * sz, 1.6 * sz, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.translate(imp.x, imp.y - lift);
      ctx.rotate((imp.rot ?? 0) + t * 14 + imp.vx * 0.08);
      ctx.scale(sz, sz);
      ctx.fillStyle = '#443C33';
      ctx.beginPath();
      ctx.moveTo(-2.6, -1.6);
      ctx.lineTo(2.5, -2.1);
      ctx.lineTo(1.9, 2.3);
      ctx.lineTo(-2.1, 1.7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(-1.4, -1.2, 2.0, 0.9);
    } else if (imp.kind === 'BLOOD') {
      ctx.fillStyle = 'rgba(127, 29, 29, 0.84)';
      ctx.beginPath();
      ctx.ellipse(imp.x, imp.y, 2.0 + t * 1.4, 1.4 + t * 1.1, imp.vx * 0.05, 0, Math.PI * 2);
      ctx.fill();
    } else if (imp.kind === 'SMOKE_WISP') {
      const sr = (5.8 + t * 17.5) * sz;
      ctx.globalAlpha = (1 - t) * 0.56;
      const wGrad = ctx.createRadialGradient(imp.x - sr * 0.24, imp.y - sr * 0.24, 1, imp.x, imp.y, sr);
      wGrad.addColorStop(0, 'rgba(148, 163, 184, 0.84)');
      wGrad.addColorStop(0.45, 'rgba(71, 85, 105, 0.68)');
      wGrad.addColorStop(1, 'rgba(39, 39, 42, 0)');
      ctx.fillStyle = wGrad;
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, sr, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const dr = (3.8 + t * 10.5) * sz;
      ctx.globalAlpha = (1 - t) * 0.58;
      const dColor = state.theme === 'ARID' ? '199, 180, 150' : state.theme === 'URBAN' ? '164, 158, 148' : '152, 140, 118';
      const dGrad = ctx.createRadialGradient(imp.x - dr * 0.18, imp.y - dr * 0.18, 1, imp.x, imp.y, dr);
      dGrad.addColorStop(0, `rgba(${dColor}, 0.82)`);
      dGrad.addColorStop(1, `rgba(${dColor}, 0)`);
      ctx.fillStyle = dGrad;
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, dr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 13. Sunlit Battlefield Dust Motes
  ctx.save();
  ctx.fillStyle =
    state.theme === 'ARID' ? 'rgba(254, 240, 205, 0.18)' : 'rgba(241, 245, 249, 0.14)';
  for (let d = 0; d < 28; d++) {
    const dx = ((simTime * (18 + (d % 5) * 4) + d * 193) % state.width);
    const dy = ((simTime * (6 + (d % 3) * 3) + d * 137) % state.height);
    if (dx < visMinX || dx > visMaxX || dy < visMinY || dy > visMaxY) continue;
    ctx.beginPath();
    ctx.arc(dx, dy, 1.0 + (d % 2) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 14. Orbiting Tactical UAV Recon Drones & Radar Sweeps
  for (const ping of state.reconPings) {
    ctx.save();
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(ping.x, ping.y, ping.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Animated orbiting fixed-wing tactical UAV drone
    const orbitAngle = simTime * 1.45 + ping.x * 0.01;
    const orbitR = ping.radius * 0.42;
    const dx = ping.x + Math.cos(orbitAngle) * orbitR;
    const dy = ping.y + Math.sin(orbitAngle) * orbitR;
    const heading = orbitAngle + Math.PI / 2;

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(dx + 16, dy + 20, 7, 3, heading, 0, Math.PI * 2);
    ctx.fill();

    // Sensor optical scan cone
    ctx.fillStyle = 'rgba(59, 130, 246, 0.08)';
    ctx.beginPath();
    ctx.moveTo(dx, dy);
    ctx.arc(dx, dy, 88, heading - 0.35, heading + 0.35);
    ctx.closePath();
    ctx.fill();

    // Swept-wing UAV airframe
    ctx.translate(dx, dy);
    ctx.rotate(heading);
    ctx.fillStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(1, -2);
    ctx.lineTo(-3, -12);
    ctx.lineTo(-6, -12);
    ctx.lineTo(-4, -2);
    ctx.lineTo(-9, -3.5);
    ctx.lineTo(-9, 3.5);
    ctx.lineTo(-4, 2);
    ctx.lineTo(-6, 12);
    ctx.lineTo(-3, 12);
    ctx.lineTo(1, 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    // Nose sensor turret
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(4, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 15. Smooth Bilinear Reconnaissance Fog of War Shroud
  if (!state.revealMap) {
    const { fogCols, fogRows, fogVisible } = state;
    if (typeof document !== 'undefined') {
      if (!fogBufferCanvas || fogBufferCanvas.width !== fogCols || fogBufferCanvas.height !== fogRows) {
        fogBufferCanvas = document.createElement('canvas');
        fogBufferCanvas.width = fogCols;
        fogBufferCanvas.height = fogRows;
        fogImageData = null;
      }
      const fctx = fogBufferCanvas.getContext('2d');
      if (fctx) {
        if (!fogImageData || fogImageData.width !== fogCols || fogImageData.height !== fogRows) {
          fogImageData = fctx.createImageData(fogCols, fogRows);
        }
        const data = fogImageData.data;
        for (let i = 0; i < fogCols * fogRows; i++) {
          const v = fogVisible[i];
          const idx = i * 4;
          data[idx] = 9;
          data[idx + 1] = 13;
          data[idx + 2] = 12;
          data[idx + 3] = v === 2 ? 0 : v === 1 ? 92 : 204;
        }
        fctx.putImageData(fogImageData, 0, 0);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(fogBufferCanvas, 0, 0, state.width, state.height);
        ctx.restore();
      }
    }
  }

  // 15b. Acoustic Gunshot Ripples (viewport culled)
  if (showAcoustics) {
    for (const ac of state.acoustics) {
      const aMargin = ac.maxRadius + 20;
      if (ac.x < visMinX - aMargin || ac.x > visMaxX + aMargin || ac.y < visMinY - aMargin || ac.y > visMaxY + aMargin) continue;
      const t = ac.age / ac.maxAge;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.72;
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ac.x, ac.y, 8 + t * ac.maxRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 16. Squad Floating Health Bars (word-free, viewport culled)
  for (const sq of state.squads) {
    if (sq.soldiers.length === 0) continue;
    if (sq.x < visMinX - 80 || sq.x > visMaxX + 80 || sq.y < visMinY - 80 || sq.y > visMaxY + 80) continue;
    if (sq.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, sq.x, sq.y)) continue;
    renderSquadBadge(ctx, sq, state.selectedSquadIds.includes(sq.id));
  }

  // 17. Subtle Tactical Signal Ripples (word-free visual cues)
  for (const cal of state.callouts) {
    const t = cal.age / cal.maxAge;
    ctx.save();
    ctx.globalAlpha = Math.max(0, (1 - t) * 0.55);
    ctx.strokeStyle =
      cal.tone === 'RED'
        ? '#F87171'
        : cal.tone === 'AMBER'
        ? '#FBBF24'
        : cal.tone === 'GREEN'
        ? '#34D399'
        : '#60A5FA';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cal.x, cal.y + 18, 8 + t * 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 18. Active Ability Targeting Reticle
  if (state.activeAbilityTarget && hoverWorld) {
    ctx.save();
    const radius =
      state.activeAbilityTarget.abilityId === 'UAV_RECON'
        ? 210
        : state.activeAbilityTarget.abilityId === 'SMOKE'
        ? 78
        : state.activeAbilityTarget.abilityId === 'BARRAGE'
        ? 75
        : 52;
    ctx.strokeStyle = state.activeAbilityTarget.abilityId === 'UAV_RECON' ? '#3B82F6' : '#F59E0B';
    ctx.fillStyle = state.activeAbilityTarget.abilityId === 'UAV_RECON' ? 'rgba(59,130,246,0.12)' : 'rgba(245,158,11,0.12)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(hoverWorld.x, hoverWorld.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 18b. Builder Construction Blueprint Preview (word-free)
  if (state.activeBuildTarget && hoverWorld) {
    const bDef = BUILDING_DEFS[state.activeBuildTarget.buildingKind];
    const validPos = canPlaceBuilding(state, bDef.kind, hoverWorld.x, hoverWorld.y);
    const affordable =
      state.friendlyManpower >= bDef.manpowerCost &&
      state.friendlyMunitions >= bDef.munitionsCost;
    const ok = validPos && affordable;
    const bx = hoverWorld.x - bDef.w / 2;
    const by = hoverWorld.y - bDef.h / 2;

    ctx.save();
    const ringRadius =
      bDef.attackRange ??
      bDef.healRadius ??
      bDef.resupplyRadius ??
      (bDef.kind === 'RADAR_TOWER' ? bDef.sightRange : bDef.kind === 'MOTOR_POOL' ? 185 : 0);
    if (ringRadius > 0) {
      ctx.strokeStyle = ok ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.30)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(hoverWorld.x, hoverWorld.y, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = ok ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.22)';
    ctx.strokeStyle = ok ? '#10B981' : '#EF4444';
    ctx.lineWidth = 2.2;
    ctx.fillRect(bx, by, bDef.w, bDef.h);
    ctx.strokeRect(bx, by, bDef.w, bDef.h);

    // Architectural corner brackets
    ctx.lineWidth = 3;
    for (const [cx, cy, dx, dy] of [
      [bx, by, 12, 12],
      [bx + bDef.w, by, -12, 12],
      [bx, by + bDef.h, 12, -12],
      [bx + bDef.w, by + bDef.h, -12, -12],
    ]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 19. Attack-Move, Suppress Zone & Cover-Snap Hover Indicators
  if ((state.attackMoveMode || state.suppressMode) && hoverWorld) {
    ctx.save();
    if (state.suppressMode) {
      ctx.strokeStyle = '#F59E0B';
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(hoverWorld.x, hoverWorld.y, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(hoverWorld.x, hoverWorld.y, 14, 0, Math.PI * 2);
    ctx.moveTo(hoverWorld.x - 20, hoverWorld.y);
    ctx.lineTo(hoverWorld.x + 20, hoverWorld.y);
    ctx.moveTo(hoverWorld.x, hoverWorld.y - 20);
    ctx.lineTo(hoverWorld.x, hoverWorld.y + 20);
    ctx.stroke();
    ctx.restore();
  } else if (
    hoverWorld &&
    !state.activeBuildTarget &&
    !state.activeAbilityTarget &&
    state.selectedSquadIds.some((id) => {
      const s = state.squads.find((sq) => sq.id === id);
      return s && !UNIT_DEFS[s.type].isVehicle;
    })
  ) {
    let bestCov: (typeof state.coverNodes)[number] | null = null;
    let bestCovDist = 56;
    for (const cov of state.coverNodes) {
      const cd = Math.hypot(cov.x - hoverWorld.x, cov.y - hoverWorld.y);
      if (cd < bestCovDist) {
        bestCovDist = cd;
        bestCov = cov;
      }
    }
    if (bestCov) {
      ctx.save();
      ctx.strokeStyle = bestCov.level === 'HEAVY' ? 'rgba(16, 185, 129, 0.78)' : 'rgba(96, 165, 250, 0.78)';
      ctx.fillStyle = bestCov.level === 'HEAVY' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(96, 165, 250, 0.14)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(bestCov.x, bestCov.y, bestCov.radius + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // 19b. Multi-Layer World-Anchored Drifting Cloud & Smoke Shadows
  ctx.save();
  for (let c = 0; c < 6; c++) {
    const cx = ((c * 940 + simTime * (15 + (c % 3) * 5)) % (state.width + 1000)) - 500;
    const cy = ((c * 580 + simTime * (6 + (c % 2) * 3)) % (state.height + 600)) - 300;
    const cw = 360 + (c % 3) * 140;
    const ch = 190 + (c % 2) * 90;
    if (cx + cw < visMinX || cx - cw > visMaxX || cy + ch < visMinY || cy - ch > visMaxY) continue;
    const cGrad = ctx.createRadialGradient(cx, cy, cw * 0.15, cx, cy, cw);
    cGrad.addColorStop(0, 'rgba(6, 10, 14, 0.15)');
    cGrad.addColorStop(0.62, 'rgba(6, 10, 14, 0.08)');
    cGrad.addColorStop(1, 'rgba(6, 10, 14, 0)');
    ctx.fillStyle = cGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, cw, ch, 0.28 + (c % 2) * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.restore();

  // 20. Directional Sunlight Grading, Film Grain & Tactical Lens Vignette
  const sunWash = ctx.createLinearGradient(0, 0, width, height);
  sunWash.addColorStop(0, 'rgba(255, 240, 212, 0.055)');
  sunWash.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
  sunWash.addColorStop(1, 'rgba(10, 15, 20, 0.09)');
  ctx.fillStyle = sunWash;
  ctx.fillRect(0, 0, width, height);

  const grainPat = getFilmGrainPattern(ctx);
  if (grainPat) {
    ctx.save();
    const gx = Math.floor((simTime * 193) % 160);
    const gy = Math.floor((simTime * 127) % 160);
    ctx.translate(-gx, -gy);
    ctx.fillStyle = grainPat;
    ctx.fillRect(gx, gy, width, height);
    ctx.restore();
  }

  const vig = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.36, width / 2, height / 2, Math.max(width, height) * 0.80);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(5, 8, 9, 0.34)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // 20b. Grounded Cartographic Scale Bar & North Indicator
  const scalePx = 100 * camera.zoom;
  const sbX = width - scalePx - 20;
  const sbY = height - 18;
  ctx.save();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sbX, sbY - 4);
  ctx.lineTo(sbX, sbY);
  ctx.lineTo(sbX + scalePx, sbY);
  ctx.lineTo(sbX + scalePx, sbY - 4);
  ctx.stroke();
  ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('100 m', sbX + scalePx / 2, sbY - 6);
  ctx.restore();

  // 21. Screen-Space Marquee Selection Box
  if (selectionBox) {
    const x = Math.min(selectionBox.startX, selectionBox.endX);
    const y = Math.min(selectionBox.startY, selectionBox.endY);
    const w = Math.abs(selectionBox.endX - selectionBox.startX);
    const h = Math.abs(selectionBox.endY - selectionBox.startY);
    ctx.save();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.strokeStyle = '#60A5FA';
    ctx.lineWidth = 1.5;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

function drawOrganicCanopy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  lobes: number,
  jaggedness: number
) {
  ctx.beginPath();
  const steps = lobes * 3;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const mod = 1 + Math.sin(a * lobes) * jaggedness + Math.cos(a * (lobes - 3)) * (jaggedness * 0.5);
    const r = radius * mod;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function renderMapProp(ctx: CanvasRenderingContext2D, prop: MapProp) {
  ctx.save();
  ctx.translate(prop.x, prop.y);
  ctx.rotate(prop.rotation);

  if (prop.kind === 'CAR') {
    const hw = prop.w / 2;
    const hh = prop.h / 2;
    // Soft two-pass cast shadow
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.beginPath();
    ctx.roundRect(-hw + 4, -hh + 5, prop.w + 3, prop.h + 3, 5);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.40)';
    ctx.beginPath();
    ctx.roundRect(-hw + 3, -hh + 4, prop.w, prop.h, 4);
    ctx.fill();

    // Rubber tires
    ctx.fillStyle = '#151718';
    ctx.fillRect(-hw + 3, -hh - 1.5, 6.5, 2.2);
    ctx.fillRect(hw - 9.5, -hh - 1.5, 6.5, 2.2);
    ctx.fillRect(-hw + 3, hh - 0.7, 6.5, 2.2);
    ctx.fillRect(hw - 9.5, hh - 0.7, 6.5, 2.2);

    // Metallic contoured chassis
    const grad = ctx.createLinearGradient(0, -hh, 0, hh);
    grad.addColorStop(0, prop.color ?? '#64748B');
    grad.addColorStop(0.38, '#E2E8F0');
    grad.addColorStop(0.62, prop.color ?? '#64748B');
    grad.addColorStop(1, '#334155');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, prop.w, prop.h, 4);
    ctx.fill();

    // Hood crease lines & front grille
    ctx.strokeStyle = 'rgba(0,0,0,0.24)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hw - 9, -hh + 3);
    ctx.lineTo(hw - 1.5, -hh + 4);
    ctx.moveTo(hw - 9, hh - 3);
    ctx.lineTo(hw - 1.5, hh - 4);
    ctx.stroke();
    ctx.fillStyle = '#111315';
    ctx.fillRect(hw - 1.2, -hh + 4, 1.2, prop.h - 8);

    // Side mirrors
    ctx.fillStyle = prop.color ?? '#64748B';
    ctx.fillRect(3, -hh - 2.2, 2.2, 2.2);
    ctx.fillRect(3, hh, 2.2, 2.2);

    // Tinted glass windshield & rear window with sky specular sheen
    ctx.fillStyle = '#16202C';
    ctx.fillRect(2, -hh + 2.2, 5.5, prop.h - 4.4);
    ctx.fillRect(-hw + 2.5, -hh + 2.2, 4, prop.h - 4.4);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.28)';
    ctx.fillRect(3, -hh + 2.8, 2, prop.h - 6.5);
    ctx.fillRect(-hw + 3.2, -hh + 2.8, 1.5, prop.h - 6.5);

    // Cabin roof + subtle roof rails
    ctx.fillStyle = prop.color ?? '#64748B';
    ctx.beginPath();
    ctx.roundRect(-hw + 6.5, -hh + 2.2, 10.5, prop.h - 4.4, 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-hw + 7, -hh + 3, 9.5, prop.h - 6);

    // Headlights & taillights
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(hw - 1.5, -hh + 2, 1.5, 3);
    ctx.fillRect(hw - 1.5, hh - 5, 1.5, 3);
    ctx.fillStyle = '#991B1B';
    ctx.fillRect(-hw, -hh + 2, 1.5, 3);
    ctx.fillRect(-hw, hh - 5, 1.5, 3);

    ctx.strokeStyle = 'rgba(0,0,0,0.62)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, prop.w, prop.h, 4);
    ctx.stroke();
  } else if (prop.kind === 'CONTAINER') {
    const hw = prop.w / 2;
    const hh = prop.h / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(-hw + 7, -hh + 8, prop.w + 2, prop.h + 2);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(-hw + 5, -hh + 6, prop.w, prop.h);

    ctx.fillStyle = prop.color ?? '#7C2D12';
    ctx.fillRect(-hw, -hh, prop.w, prop.h);
    // Directional corrugated steel ribs (sunlit ridge + shadowed trough)
    for (let rx = -hw + 3; rx < hw - 2; rx += 4) {
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(rx, -hh + 1, 1.3, prop.h - 2);
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(rx + 1.4, -hh + 1, 1.4, prop.h - 2);
    }
    // Corner ISO twist-lock castings & rust wear
    ctx.fillStyle = 'rgba(120, 53, 15, 0.42)';
    ctx.fillRect(-hw + 8, -hh + 3, 12, 4);
    ctx.fillRect(hw - 18, hh - 7, 10, 3);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.28)';
    ctx.fillRect(-hw, -hh, 3, 3);
    ctx.fillRect(hw - 3, -hh, 3, 3);
    ctx.fillRect(-hw, hh - 3, 3, 3);
    ctx.fillRect(hw - 3, hh - 3, 3, 3);

    ctx.strokeStyle = 'rgba(255,255,255,0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-hw, hh);
    ctx.lineTo(-hw, -hh);
    ctx.lineTo(hw, -hh);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.68)';
    ctx.strokeRect(-hw, -hh, prop.w, prop.h);
  } else if (prop.kind === 'TRUCK') {
    const hw = prop.w / 2;
    const hh = prop.h / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-hw + 4, -hh + 5, prop.w + 2, prop.h + 2);
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(-hw + 3, -hh + 4, prop.w, prop.h);

    // 6x6 Tires
    ctx.fillStyle = '#151718';
    for (const wx of [-hw + 3, -hw + 12, hw - 10]) {
      ctx.fillRect(wx, -hh - 1.5, 6, 2.2);
      ctx.fillRect(wx, hh - 0.7, 6, 2.2);
    }

    // Canvas-topped cargo bed
    ctx.fillStyle = prop.color ?? '#5C6450';
    ctx.fillRect(-hw, -hh, prop.w - 11, prop.h);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    for (let rib = -hw + 5; rib < hw - 13; rib += 5.5) {
      ctx.beginPath();
      ctx.moveTo(rib, -hh + 1);
      ctx.lineTo(rib, hh - 1);
      ctx.stroke();
    }

    // Steel cab & split windshield
    ctx.fillStyle = '#4B5242';
    ctx.fillRect(hw - 11, -hh + 0.5, 11, prop.h - 1);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(hw - 5.5, -hh + 2, 3.2, prop.h - 4);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(hw - 1.2, -hh + 2, 1.2, 2.6);
    ctx.fillRect(hw - 1.2, hh - 4.6, 1.2, 2.6);

    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeRect(-hw, -hh, prop.w, prop.h);
  } else if (prop.kind === 'FUEL_TANK') {
    const hw = prop.w / 2;
    const hh = prop.h / 2;
    // Gravel berm shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.roundRect(-hw + 5, -hh + 6, prop.w, prop.h, 8);
    ctx.fill();

    // Saddle cradle supports
    ctx.fillStyle = '#475569';
    ctx.fillRect(-hw + 10, -hh - 2, 6, prop.h + 4);
    ctx.fillRect(hw - 16, -hh - 2, 6, prop.h + 4);

    // Cylindrical white-silver aviation fuel tank
    const grad = ctx.createLinearGradient(0, -hh, 0, hh);
    grad.addColorStop(0, '#F1F5F9');
    grad.addColorStop(0.35, prop.color ?? '#CBD5E1');
    grad.addColorStop(1, '#64748B');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, prop.w, prop.h, 10);
    ctx.fill();

    // Steel weld seams & valve hatch + hazard band
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.lineWidth = 1.1;
    for (const sx of [-hw + 16, 0, hw - 16]) {
      ctx.beginPath();
      ctx.moveTo(sx, -hh + 1);
      ctx.lineTo(sx, hh - 1);
      ctx.stroke();
    }
    ctx.fillStyle = '#D97706';
    ctx.fillRect(hw - 10, -hh + 2, 3, prop.h - 4);
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, prop.w, prop.h, 10);
    ctx.stroke();
  } else {
    const rx = prop.w / 2;
    const ry = prop.h / 2;
    // Dust halo + SE rock shadow
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath();
    ctx.ellipse(5, 6, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    const grad = ctx.createLinearGradient(-rx, -ry, rx, ry);
    grad.addColorStop(0, '#ADA08C');
    grad.addColorStop(0.45, '#7E7261');
    grad.addColorStop(1, '#433C32');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.9, -ry * 0.2);
    ctx.lineTo(-rx * 0.4, -ry * 0.9);
    ctx.lineTo(rx * 0.5, -ry * 0.8);
    ctx.lineTo(rx * 0.95, 0);
    ctx.lineTo(rx * 0.4, ry * 0.85);
    ctx.lineTo(-rx * 0.6, ry * 0.75);
    ctx.closePath();
    ctx.fill();
    // Sunlit ridge crest & crevice crack
    ctx.strokeStyle = 'rgba(245, 236, 220, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.55, -ry * 0.2);
    ctx.lineTo(0, -ry * 0.55);
    ctx.lineTo(rx * 0.35, -ry * 0.15);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(28, 24, 18, 0.52)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.3, -ry * 0.5);
    ctx.lineTo(rx * 0.2, ry * 0.3);
    ctx.stroke();
    ctx.strokeStyle = '#322C24';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

function renderBuilding(ctx: CanvasRenderingContext2D, b: Building, state: BattleState) {
  const simTime = state.stats.elapsedSeconds;
  ctx.save();
  if (b.hp <= 0) {
    // Realistic shattered concrete foundation, exposed rebar, & rubble piles
    ctx.fillStyle = '#25211D';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = 'rgba(14, 12, 10, 0.76)';
    ctx.fillRect(b.x + 6, b.y + 6, b.w - 12, b.h - 12);
    ctx.strokeStyle = '#474038';
    ctx.lineWidth = 1;
    for (let i = 0; i < 10; i++) {
      const rx = b.x + 8 + ((i * 23) % Math.max(12, b.w - 18));
      const ry = b.y + 8 + ((i * 17) % Math.max(12, b.h - 18));
      ctx.fillStyle = i % 2 === 0 ? '#575046' : '#3E3932';
      ctx.fillRect(rx, ry, 7, 5);
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + 9, ry + 6);
      ctx.stroke();
    }
    ctx.strokeStyle = '#1A1714';
    ctx.lineWidth = 2;
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.restore();
    return;
  }

  // 6b. Under-Construction Scaffolding Pad (word-free)
  if (b.isConstructing) {
    const prog = Math.max(0.05, Math.min(1, b.buildProgress ?? 0));
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;

    // Poured concrete slab
    ctx.fillStyle = '#57534E';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(b.x + 5, b.y + 5, b.w - 10, b.h - 10);

    // Steel rebar grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    for (let rx = b.x + 10; rx < b.x + b.w - 6; rx += 12) {
      ctx.beginPath();
      ctx.moveTo(rx, b.y + 6);
      ctx.lineTo(rx, b.y + b.h - 6);
      ctx.stroke();
    }
    for (let ry = b.y + 10; ry < b.y + b.h - 6; ry += 12) {
      ctx.beginPath();
      ctx.moveTo(b.x + 6, ry);
      ctx.lineTo(b.x + b.w - 6, ry);
      ctx.stroke();
    }

    // Erected framing proportional to progress
    const frameW = (b.w - 14) * prog;
    const frameH = (b.h - 14) * prog;
    ctx.fillStyle = b.faction === 'FRIENDLY' ? 'rgba(59, 130, 246, 0.22)' : 'rgba(239, 68, 68, 0.22)';
    ctx.fillRect(cx - frameW / 2, cy - frameH / 2, frameW, frameH);
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - frameW / 2, cy - frameH / 2, frameW, frameH);

    // Hazard perimeter cones
    ctx.fillStyle = '#F97316';
    for (const [kx, ky] of [
      [b.x + 4, b.y + 4],
      [b.x + b.w - 8, b.y + 4],
      [b.x + 4, b.y + b.h - 8],
      [b.x + b.w - 8, b.y + b.h - 8],
    ]) {
      ctx.fillRect(kx, ky, 4, 4);
    }

    // Faction border
    ctx.strokeStyle = state.selectedBuildingId === b.id ? '#10B981' : b.faction === 'FRIENDLY' ? '#3B82F6' : '#EF4444';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.setLineDash([]);

    // Radial progress ring
    ctx.fillStyle = 'rgba(17, 22, 21, 0.85)';
    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(cx, cy, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Soft two-layer NW->SE directional cast shadow + subtle ambient foundation pad
  ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
  ctx.beginPath();
  ctx.moveTo(b.x + b.w, b.y);
  ctx.lineTo(b.x + b.w + 22, b.y + 24);
  ctx.lineTo(b.x + b.w + 22, b.y + b.h + 24);
  ctx.lineTo(b.x + 22, b.y + b.h + 24);
  ctx.lineTo(b.x, b.y + b.h);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
  ctx.beginPath();
  ctx.moveTo(b.x + b.w, b.y);
  ctx.lineTo(b.x + b.w + 14, b.y + 16);
  ctx.lineTo(b.x + b.w + 14, b.y + b.h + 16);
  ctx.lineTo(b.x + 14, b.y + b.h + 16);
  ctx.lineTo(b.x, b.y + b.h);
  ctx.closePath();
  ctx.fill();

  // 2.5D Vertical South & East Wall Extrusion for true architectural height & depth
  const hasTallWalls =
    b.kind !== 'AA_EMPLACEMENT' &&
    b.kind !== 'HOWITZER_PIT' &&
    b.kind !== 'SUPPLY_DEPOT' &&
    b.kind !== 'FIELD_HOSPITAL';
  if (hasTallWalls) {
    const wallDepth = b.kind === 'HANGAR' || b.kind === 'BARRACKS' || b.isCommandBase ? 11 : b.kind === 'BUNKER' ? 5 : 9;
    // South sunlit/shaded masonry/steel facade
    ctx.fillStyle = b.kind === 'WAREHOUSE' || b.kind === 'HANGAR' || b.kind === 'MOTOR_POOL' ? '#363C40' : '#4E473D';
    ctx.beginPath();
    ctx.moveTo(b.x, b.y + b.h);
    ctx.lineTo(b.x + b.w, b.y + b.h);
    ctx.lineTo(b.x + b.w + wallDepth * 0.65, b.y + b.h + wallDepth);
    ctx.lineTo(b.x + wallDepth * 0.65, b.y + b.h + wallDepth);
    ctx.closePath();
    ctx.fill();

    // East shadowed side facade
    ctx.fillStyle = b.kind === 'WAREHOUSE' || b.kind === 'HANGAR' || b.kind === 'MOTOR_POOL' ? '#24292C' : '#332E28';
    ctx.beginPath();
    ctx.moveTo(b.x + b.w, b.y);
    ctx.lineTo(b.x + b.w + wallDepth * 0.65, b.y + wallDepth);
    ctx.lineTo(b.x + b.w + wallDepth * 0.65, b.y + b.h + wallDepth);
    ctx.lineTo(b.x + b.w, b.y + b.h);
    ctx.closePath();
    ctx.fill();

    // Window / bay door accents on south wall for urban & residential structures
    if (b.kind === 'RESIDENTIAL' || b.kind === 'COMPOUND' || b.kind === 'BARRACKS') {
      ctx.fillStyle = 'rgba(15, 23, 30, 0.72)';
      for (let wx = b.x + 14; wx < b.x + b.w - 18; wx += 22) {
        ctx.fillRect(wx + 2, b.y + b.h + 2.5, 9, Math.max(2, wallDepth - 5));
      }
    }
  }

  // Rooftop textured material
  if (b.kind === 'WAREHOUSE' || b.kind === 'MOTOR_POOL' || b.kind === 'HANGAR') {
    const mPat = getMetalRoofPattern(ctx);
    ctx.fillStyle = mPat ?? '#535B60';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    if (b.kind === 'WAREHOUSE') {
      for (const sx of [b.x + b.w * 0.28, b.x + b.w * 0.58]) {
        ctx.fillStyle = 'rgba(0,0,0,0.34)';
        ctx.fillRect(sx + 2, b.y + 15, 19, 12);
        ctx.fillStyle = '#334155';
        ctx.fillRect(sx, b.y + 13, 19, 12);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.30)';
        ctx.fillRect(sx + 2, b.y + 14.5, 7, 9);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(b.x + 4, b.y + b.h / 2);
      ctx.lineTo(b.x + b.w - 4, b.y + b.h / 2);
      ctx.stroke();
    }
    // Corrugated seam grime & NW roof lip highlight
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(b.x + 1, b.y + 1, b.w - 2, 1.5);
  } else {
    const cPat = getConcreteRoofPattern(ctx);
    ctx.fillStyle = cPat ?? '#857B6C';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    if (b.isCommandBase) {
      ctx.fillStyle = b.faction === 'FRIENDLY' ? 'rgba(26, 52, 68, 0.78)' : 'rgba(68, 28, 28, 0.78)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.kind === 'COMPOUND') {
      ctx.fillStyle = 'rgba(110, 92, 70, 0.24)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.kind === 'FIELD_HOSPITAL') {
      ctx.fillStyle = 'rgba(68, 86, 58, 0.72)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.kind === 'SUPPLY_DEPOT') {
      ctx.fillStyle = 'rgba(84, 76, 56, 0.65)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }

    if (
      b.kind !== 'BUNKER' &&
      b.kind !== 'RADAR_TOWER' &&
      b.kind !== 'AA_EMPLACEMENT' &&
      b.kind !== 'FIELD_HOSPITAL' &&
      b.kind !== 'SUPPLY_DEPOT' &&
      b.kind !== 'HOWITZER_PIT'
    ) {
      // Weathering & rainwater runoff stains around parapet corners
      ctx.fillStyle = 'rgba(15, 18, 16, 0.14)';
      ctx.fillRect(b.x + 10, b.y + 10, b.w * 0.32, 6);
      ctx.fillRect(b.x + b.w * 0.52, b.y + b.h - 16, b.w * 0.36, 6);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(b.x + 8, b.y + 8, b.w - 16, b.h - 16);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(b.x + 8, b.y + 8, b.w - 16, 4);
      ctx.fillRect(b.x + 8, b.y + 8, 4, b.h - 16);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(b.x + 8, b.y + b.h - 8);
      ctx.lineTo(b.x + 8, b.y + 8);
      ctx.lineTo(b.x + b.w - 8, b.y + 8);
      ctx.stroke();
    }
  }

  ctx.strokeStyle =
    state.selectedBuildingId === b.id
      ? '#10B981'
      : b.faction === 'FRIENDLY'
      ? '#3B82F6'
      : b.faction === 'HOSTILE'
      ? '#EF4444'
      : '#3A352F';
  ctx.lineWidth = b.faction !== 'NEUTRAL' || state.selectedBuildingId === b.id ? 2.6 : 1.8;
  ctx.strokeRect(b.x, b.y, b.w, b.h);

  if (b.isCommandBase) {
    // Detailed HESCO bastion perimeter cells + guy-roped camo tactical tent
    const hescoZones = [
      [b.x - 4, b.y - 4],
      [b.x + b.w - 22, b.y - 4],
      [b.x - 4, b.y + b.h - 2],
      [b.x + b.w - 22, b.y + b.h - 2],
    ];
    for (const [hx, hy] of hescoZones) {
      for (let cell = 0; cell < 3; cell++) {
        ctx.fillStyle = cell % 2 === 0 ? '#C4B18C' : '#AD9972';
        ctx.fillRect(hx + cell * 7.2, hy, 6.8, 6);
        ctx.strokeStyle = '#6B5D44';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(hx + cell * 7.2, hy, 6.8, 6);
      }
    }
    // Camo-netted TOC extension + taut guy-lines
    ctx.fillStyle = b.faction === 'FRIENDLY' ? 'rgba(63, 84, 54, 0.68)' : 'rgba(92, 68, 52, 0.68)';
    ctx.fillRect(b.x + 6, b.y + 6, 28, 19);
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.28)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(b.x + 6, b.y + 6);
    ctx.lineTo(b.x + 2, b.y + 2);
    ctx.moveTo(b.x + 34, b.y + 6);
    ctx.lineTo(b.x + 38, b.y + 2);
    ctx.stroke();

    // Rotating tactical SATCOM / air-search dish
    ctx.fillStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.arc(b.x + 20, b.y + 18, 6.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(b.x + 20, b.y + 18);
    ctx.lineTo(
      b.x + 20 + Math.cos(simTime * 1.3) * 5.8,
      b.y + 18 + Math.sin(simTime * 1.3) * 5.8
    );
    ctx.stroke();

    // Quiet-power diesel generator + exhaust muffler + supply crates
    ctx.fillStyle = '#475569';
    ctx.fillRect(b.x + b.w - 28, b.y + 13, 15, 10);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(b.x + b.w - 26, b.y + 15, 4, 6);
    ctx.fillStyle = '#536243';
    ctx.fillRect(b.x + b.w - 25, b.y + b.h - 22, 8.5, 7);
    ctx.fillRect(b.x + b.w - 14.5, b.y + b.h - 21, 7.5, 6);
    ctx.fillStyle = '#365314';
    ctx.beginPath();
    ctx.arc(b.x + 15, b.y + b.h - 15, 4.2, 0, Math.PI * 2);
    ctx.arc(b.x + 25, b.y + b.h - 15, 4.2, 0, Math.PI * 2);
    ctx.fill();

    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const emblemColor = b.faction === 'FRIENDLY' ? 'rgba(96, 165, 250, 0.72)' : 'rgba(248, 113, 113, 0.72)';
    ctx.strokeStyle = emblemColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = emblemColor;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 10 : 4.2;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Flagpole & animated waving custom base flag beside FOB
    const baseFlag: FactionFlagConfig =
      b.faction === 'FRIENDLY'
        ? state.playerFlag
        : {
            layout: 'CHEVRON',
            primaryColor: '#7F1D1D',
            secondaryColor: '#18181B',
            tertiaryColor: '#EF4444',
            emblem: 'SWORDS',
            emblemColor: '#FECACA',
          };
    drawFlagpoleWithClothFlag(
      ctx,
      baseFlag,
      b.x + b.w - 10,
      b.y + 12,
      38,
      32,
      19,
      simTime,
      b.x * 0.02
    );
  } else if (b.kind === 'BUNKER') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Layered stitched sandbag apron around all 4 sides
    ctx.fillStyle = '#B8A47E';
    for (let s = 0; s < 5; s++) {
      ctx.fillRect(b.x + 12 + s * 10, b.y - 3.5, 9, 5);
      ctx.fillRect(b.x + 12 + s * 10, b.y + b.h - 1.5, 9, 5);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(b.x + 12 + s * 10, b.y - 3.5, 9, 5);
      ctx.strokeRect(b.x + 12 + s * 10, b.y + b.h - 1.5, 9, 5);
    }
    // Chamfered heavy concrete octagon roof cap + drainage grooves
    ctx.fillStyle = '#6E6B64';
    ctx.beginPath();
    ctx.moveTo(b.x + 14, b.y + 8);
    ctx.lineTo(b.x + b.w - 14, b.y + 8);
    ctx.lineTo(b.x + b.w - 8, b.y + 14);
    ctx.lineTo(b.x + b.w - 8, b.y + b.h - 14);
    ctx.lineTo(b.x + b.w - 14, b.y + b.h - 8);
    ctx.lineTo(b.x + 14, b.y + b.h - 8);
    ctx.lineTo(b.x + 8, b.y + b.h - 14);
    ctx.lineTo(b.x + 8, b.y + 14);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Rooftop ventilation mushroom pipe
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.arc(b.x + 18, b.y + 18, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Firing embrasure slits
    ctx.fillStyle = '#18181B';
    ctx.fillRect(b.x + 22, b.y + 11, b.w - 44, 3);
    ctx.fillRect(b.x + 22, b.y + b.h - 14, b.w - 44, 3);
    ctx.fillRect(b.x + 11, b.y + 22, 3, b.h - 44);
    ctx.fillRect(b.x + b.w - 14, b.y + 22, 3, b.h - 44);

    // Automated .50 cal CROWS II Remote Weapon Station + Brass Catcher + FLIR Pod
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(b.turretFacing ?? 0);
    ctx.fillStyle = '#262B29';
    ctx.beginPath();
    ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111415';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(25, 0);
    ctx.stroke();
    ctx.fillStyle = '#3F4F35';
    ctx.fillRect(-4, -8.5, 7.5, 4.5);
    ctx.fillStyle = '#57534E';
    ctx.fillRect(-5, 3.5, 4.5, 3.8); // Brass catcher bag
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(1, 3.5, 5.4, 4.2);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(5.5, 4.3, 1.5, 2.6);
    if ((b.muzzleFlashTimer ?? 0) > 0) {
      const mGlow = ctx.createRadialGradient(27, 0, 1, 27, 0, 22);
      mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
      mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(27, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.moveTo(25.5, -1.5);
      ctx.lineTo(36, 0);
      ctx.lineTo(25.5, 1.5);
      ctx.lineTo(27.5, 6);
      ctx.lineTo(25, 1.5);
      ctx.lineTo(27.5, -6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(26.5, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (b.kind === 'MOTOR_POOL') {
    // Forward Vehicle Bay: tarmac oil-pit apron, yellow hazard stripes, gantry trolley & spare roadwheels
    ctx.fillStyle = '#2B3033';
    ctx.fillRect(b.x + 6, b.y + b.h - 26, b.w - 12, 20);
    // Oil maintenance pit grate
    ctx.fillStyle = '#181B1D';
    ctx.fillRect(b.x + b.w * 0.34, b.y + b.h - 22, b.w * 0.32, 8);
    // Yellow/black safety bay markings
    ctx.fillStyle = '#D97706';
    for (let sx = b.x + 12; sx < b.x + b.w - 16; sx += 18) {
      ctx.fillRect(sx, b.y + b.h - 9, 10, 3);
    }
    // Overhead steel gantry crane rail + rolling hoist trolley across shelter
    ctx.fillStyle = '#B45309';
    ctx.fillRect(b.x + 10, b.y + b.h * 0.42, b.w - 20, 7);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(b.x + 10, b.y + b.h * 0.42, b.w - 20, 7);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(b.x + b.w * 0.46, b.y + b.h * 0.42 - 2, 12, 11);

    // Oil drums, spare roadwheel & track pallet
    ctx.fillStyle = '#365314';
    ctx.beginPath();
    ctx.arc(b.x + 20, b.y + 20, 5.5, 0, Math.PI * 2);
    ctx.arc(b.x + 33, b.y + 20, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#991B1B';
    ctx.beginPath();
    ctx.arc(b.x + 46, b.y + 20, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#151718';
    ctx.beginPath();
    ctx.arc(b.x + 20, b.y + 34, 4.8, 0, Math.PI * 2);
    ctx.fill();

    // Spinning turbine roof extractor fan
    const vx = b.x + b.w - 26;
    const vy = b.y + 22;
    ctx.fillStyle = '#1E2427';
    ctx.beginPath();
    ctx.arc(vx, vy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.4;
    for (let f = 0; f < 4; f++) {
      const a = simTime * 6 + (f * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.lineTo(vx + Math.cos(a) * 6.5, vy + Math.sin(a) * 6.5);
      ctx.stroke();
    }
  } else if (b.kind === 'RADAR_TOWER') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Diesel power generator + HVAC comms shelter box
    ctx.fillStyle = '#475569';
    ctx.fillRect(b.x + 8, b.y + 8, 16, 12);
    ctx.fillStyle = '#334155';
    ctx.fillRect(b.x + b.w - 23, b.y + b.h - 19, 15, 11);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(b.x + b.w - 13, b.y + b.h - 17, 4, 7);

    // Cross-braced steel lattice tower base
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(b.x + 14, b.y + 14);
    ctx.lineTo(b.x + b.w - 14, b.y + b.h - 14);
    ctx.moveTo(b.x + b.w - 14, b.y + 14);
    ctx.lineTo(b.x + 14, b.y + b.h - 14);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(b.x + 16, b.y + 16, b.w - 32, b.h - 32);

    // Subtle friendly radar sweep cone
    const dishAngle = b.turretFacing ?? simTime * 1.4;
    if (b.faction === 'FRIENDLY') {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, 88, dishAngle - 0.34, dishAngle + 0.34);
      ctx.closePath();
      ctx.fill();
    }

    // Rotating AN/TPQ Phased-Array Dish with Dipole Feed Array
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dishAngle);
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(-4, -18.5, 8, 37);
    ctx.fillStyle = '#3B82F6';
    ctx.fillRect(2, -14.5, 2.5, 29);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-4, -18.5, 8, 37);
    ctx.restore();
  } else if (b.kind === 'AA_EMPLACEMENT') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Segmented octagonal sandbag gun pit (14 individual sandbags)
    for (let s = 0; s < 14; s++) {
      const a = (s * Math.PI * 2) / 14;
      const sx = cx + Math.cos(a) * 27.5;
      const sy = cy + Math.sin(a) * 27.5;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = s % 2 === 0 ? '#C2AE86' : '#AC9770';
      ctx.fillRect(-5.5, -3.2, 11, 6.4);
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(-5.5, -3.2, 11, 6.4);
      ctx.restore();
    }
    ctx.fillStyle = '#2A2F2C';
    ctx.beginPath();
    ctx.arc(cx, cy, 24, 0, Math.PI * 2);
    ctx.fill();
    // 20mm ready ammunition drum canisters
    ctx.fillStyle = '#3F4D32';
    ctx.fillRect(b.x + 8, b.y + b.h - 15, 7, 5);
    ctx.fillRect(b.x + b.w - 15, b.y + 10, 5, 7);

    // Rotating C-RAM Phalanx Turret + White Dome + 6-Barrel 20mm Rotary Gatling Pod
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(b.turretFacing ?? 0);
    // White Ku-band tracking dome
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(-4, 0, 9.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.arc(-6, -2.5, 3.2, 0, Math.PI * 2);
    ctx.fill();
    // 20mm M61 Vulcan rotary barrel cluster + barrel clamp collars
    const rotarySpin = (b.muzzleFlashTimer ?? 0) > 0 ? Math.sin(simTime * 55) * 1.1 : 0;
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(4, -3.6, 25, 7.2);
    ctx.fillStyle = '#475569';
    ctx.fillRect(6, -1.8 + rotarySpin, 22, 1.1);
    ctx.fillRect(6, 0.7 - rotarySpin, 22, 1.1);
    ctx.fillStyle = '#64748B';
    ctx.fillRect(14, -4.2, 3, 8.4);
    ctx.fillRect(24.5, -4.2, 2.8, 8.4);
    if ((b.muzzleFlashTimer ?? 0) > 0) {
      const cramGlow = ctx.createRadialGradient(31, 0, 1, 31, 0, 24);
      cramGlow.addColorStop(0, 'rgba(125, 211, 252, 0.62)');
      cramGlow.addColorStop(1, 'rgba(125, 211, 252, 0)');
      ctx.fillStyle = cramGlow;
      ctx.beginPath();
      ctx.arc(31, 0, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#BAE6FD';
      ctx.beginPath();
      ctx.moveTo(29, -1.6);
      ctx.lineTo(41, 0);
      ctx.lineTo(29, 1.6);
      ctx.lineTo(31.5, 6.2);
      ctx.lineTo(28.5, 1.4);
      ctx.lineTo(31.5, -6.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(30, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (b.kind === 'HANGAR') {
    // Hardened Aircraft Shelter (HAS) arch vault + tarmac apron + blast doors + arresters
    const archGrad = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    archGrad.addColorStop(0, '#475156');
    archGrad.addColorStop(0.5, '#768287');
    archGrad.addColorStop(1, '#3D454A');
    ctx.fillStyle = archGrad;
    ctx.fillRect(b.x + 6, b.y + 6, b.w - 12, b.h - 12);

    // Corrugated steel vault ribs
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.lineWidth = 1.6;
    for (let rx = b.x + 16; rx < b.x + b.w - 12; rx += 14) {
      ctx.beginPath();
      ctx.moveTo(rx, b.y + 6);
      ctx.lineTo(rx, b.y + b.h - 6);
      ctx.stroke();
    }
    // Rooftop lightning arrestor masts
    ctx.fillStyle = '#94A3B8';
    ctx.beginPath();
    ctx.arc(b.x + 14, b.y + 14, 2.2, 0, Math.PI * 2);
    ctx.arc(b.x + b.w - 14, b.y + 14, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Blast door apron recessed strip at south face + yellow safety line
    ctx.fillStyle = '#1E2427';
    ctx.fillRect(b.x + 18, b.y + b.h - 12, b.w - 36, 12);
    ctx.fillStyle = '#D97706';
    for (let sx = b.x + 22; sx < b.x + b.w - 28; sx += 16) {
      ctx.fillRect(sx, b.y + b.h - 4, 8, 2.5);
    }
  } else if (b.kind === 'FIELD_HOSPITAL') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Sandbagged perimeter + olive Role-2 inflatable surgical tent vault ribs
    ctx.fillStyle = '#B8A47E';
    for (let s = 0; s < 5; s++) {
      ctx.fillRect(b.x + 8 + s * 14, b.y - 3, 12, 4.5);
      ctx.fillRect(b.x + 8 + s * 14, b.y + b.h - 1.5, 12, 4.5);
      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(b.x + 8 + s * 14, b.y - 3, 12, 4.5);
      ctx.strokeRect(b.x + 8 + s * 14, b.y + b.h - 1.5, 12, 4.5);
    }
    ctx.fillStyle = '#4B5B40';
    ctx.fillRect(b.x + 6, b.y + 6, b.w - 12, b.h - 12);
    ctx.strokeStyle = 'rgba(0,0,0,0.36)';
    ctx.lineWidth = 1.6;
    for (let rx = b.x + 16; rx < b.x + b.w - 10; rx += 14) {
      ctx.beginPath();
      ctx.moveTo(rx, b.y + 6);
      ctx.lineTo(rx, b.y + b.h - 6);
      ctx.stroke();
    }

    // HVAC medical climate compressor unit + O2 tanks
    ctx.fillStyle = '#64748B';
    ctx.fillRect(b.x + b.w - 19, b.y + 10, 9, 12);
    ctx.fillStyle = '#38BDF8';
    ctx.beginPath();
    ctx.arc(b.x + b.w - 15, b.y + b.h - 13, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // White circle + crisp Red Cross emblem on roof (word-free)
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(cx, cy, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(cx - 4, cy - 11, 8, 22);
    ctx.fillRect(cx - 11, cy - 4, 22, 8);

    // Subtle green triage beacon pulse
    const medGlow = 0.25 + Math.sin(simTime * 4) * 0.15;
    ctx.fillStyle = `rgba(52, 211, 153, ${medGlow.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(b.x + 12, b.y + 12, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (b.kind === 'SUPPLY_DEPOT') {
    // Camo-netted logistics yard with stitched sandbags, ammo pallets & valved fuel bladders
    ctx.fillStyle = '#B8A47E';
    for (let s = 0; s < 5; s++) {
      ctx.fillRect(b.x + 6 + s * 15, b.y - 3, 12, 5);
      ctx.fillRect(b.x + 6 + s * 15, b.y + b.h - 2, 12, 5);
      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(b.x + 6 + s * 15, b.y - 3, 12, 5);
      ctx.strokeRect(b.x + 6 + s * 15, b.y + b.h - 2, 12, 5);
    }

    // Olive fuel bladder pillows with valve manifolds & supply hoses on left half
    ctx.fillStyle = '#3F4F35';
    ctx.beginPath();
    ctx.roundRect(b.x + 10, b.y + 10, 26, 20, 4);
    ctx.roundRect(b.x + 10, b.y + 36, 26, 20, 4);
    ctx.fill();
    ctx.strokeStyle = '#1E2420';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(b.x + 21, b.y + 18, 4, 4);
    ctx.fillRect(b.x + 21, b.y + 44, 4, 4);

    // Wooden ammo crates & brass stencil straps on right half
    const crateColors = ['#785D3B', '#536243', '#846944'];
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = crateColors[c];
      ctx.fillRect(b.x + 44, b.y + 10 + c * 18, 26, 13);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.strokeRect(b.x + 44, b.y + 10 + c * 18, 26, 13);
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(b.x + 52, b.y + 14 + c * 18, 10, 3);
    }

    // Overhead corner camo netting canopy
    ctx.fillStyle = b.faction === 'FRIENDLY' ? 'rgba(63, 84, 54, 0.52)' : 'rgba(92, 68, 52, 0.52)';
    ctx.beginPath();
    ctx.moveTo(b.x + 4, b.y + 4);
    ctx.lineTo(b.x + 44, b.y + 4);
    ctx.lineTo(b.x + 28, b.y + 28);
    ctx.lineTo(b.x + 4, b.y + 38);
    ctx.closePath();
    ctx.fill();
  } else if (b.kind === 'HOWITZER_PIT') {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // Circular ring of 16 individual sandbags + concrete blast floor
    for (let s = 0; s < 16; s++) {
      const a = (s * Math.PI * 2) / 16;
      const sx = cx + Math.cos(a) * 30.5;
      const sy = cy + Math.sin(a) * 30.5;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = s % 2 === 0 ? '#C2AE86' : '#AC9770';
      ctx.fillRect(-5.5, -3.4, 11, 6.8);
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(-5.5, -3.4, 11, 6.8);
      ctx.restore();
    }
    ctx.fillStyle = '#313532';
    ctx.beginPath();
    ctx.arc(cx, cy, 27, 0, Math.PI * 2);
    ctx.fill();

    // Stacked 155mm projectiles with brass fuzes & powder canisters
    for (let s = 0; s < 4; s++) {
      ctx.fillStyle = '#4E5B3C';
      ctx.fillRect(b.x + 8 + s * 4, b.y + b.h - 17, 3, 7);
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(b.x + 8.5 + s * 4, b.y + b.h - 18.5, 2, 1.5);
    }

    // M777 155mm Towed Howitzer rotating on gun carriage
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(b.turretFacing ?? 0);

    // Split stabilizer trails + anchor spades
    ctx.strokeStyle = '#4B5540';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-2, 0);
    ctx.lineTo(-22, -13);
    ctx.moveTo(-2, 0);
    ctx.lineTo(-22, 13);
    ctx.stroke();
    ctx.fillStyle = '#2B302C';
    ctx.fillRect(-25, -15.5, 4.5, 5);
    ctx.fillRect(-25, 10.5, 4.5, 5);

    // Carriage wheels
    ctx.fillStyle = '#151718';
    ctx.fillRect(-5, -13, 8, 3.5);
    ctx.fillRect(-5, 9.5, 8, 3.5);

    // Gun shield & breech
    ctx.fillStyle = '#556147';
    ctx.fillRect(-5, -8, 10, 16);
    ctx.strokeStyle = '#1E2420';
    ctx.lineWidth = 1;
    ctx.strokeRect(-5, -8, 10, 16);

    // Long 155mm barrel + twin recuperator cylinders + slotted double-baffle muzzle brake
    const kick = (b.muzzleFlashTimer ?? 0) > 0 ? -5.5 : 0;
    ctx.fillStyle = '#3F4640';
    ctx.fillRect(4 + kick * 0.4, -4.5, 8, 1.8);
    ctx.fillRect(4 + kick * 0.4, 2.7, 8, 1.8);
    ctx.fillStyle = '#232825';
    ctx.fillRect(4 + kick, -2.3, 30, 4.6);
    ctx.fillStyle = '#141716';
    ctx.fillRect(32 + kick, -3.9, 5.4, 7.8);
    ctx.fillStyle = '#64748B';
    ctx.fillRect(34 + kick, -3.9, 1.4, 7.8);

    if ((b.muzzleFlashTimer ?? 0) > 0) {
      const howGlow = ctx.createRadialGradient(42 + kick, 0, 2, 42 + kick, 0, 44);
      howGlow.addColorStop(0, 'rgba(253, 186, 116, 0.65)');
      howGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = howGlow;
      ctx.beginPath();
      ctx.arc(42 + kick, 0, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.moveTo(37 + kick, -2.5);
      ctx.lineTo(59 + kick, 0);
      ctx.lineTo(37 + kick, 2.5);
      ctx.closePath();
      ctx.ellipse(36 + kick, -8.5, 3.2, 8.5, -0.34, 0, Math.PI * 2);
      ctx.ellipse(36 + kick, 8.5, 3.2, 8.5, 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.ellipse(42 + kick, 0, 7, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(38 + kick, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    // Rooftop HVAC unit with spinning fan blades + galvanized duct pipe + roof access hatch
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(b.x + 18, b.y + 18, 19, 15);
    ctx.fillStyle = '#737B7F';
    ctx.fillRect(b.x + 16, b.y + 16, 19, 15);
    ctx.strokeStyle = '#9CA3AF';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(b.x + 35, b.y + 23.5);
    ctx.lineTo(b.x + 48, b.y + 23.5);
    ctx.stroke();
    ctx.fillStyle = '#1E2224';
    ctx.beginPath();
    ctx.arc(b.x + 25.5, b.y + 23.5, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.1;
    const fanAng = simTime * 7 + b.x;
    for (let f = 0; f < 3; f++) {
      const a = fanAng + (f * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.moveTo(b.x + 25.5, b.y + 23.5);
      ctx.lineTo(b.x + 25.5 + Math.cos(a) * 4.5, b.y + 23.5 + Math.sin(a) * 4.5);
      ctx.stroke();
    }

    if (b.w >= 95) {
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.arc(b.x + b.w - 20, b.y + 24, 9.5, 0, Math.PI * 2);
      ctx.fill();
      const wtGrad = ctx.createRadialGradient(
        b.x + b.w - 24,
        b.y + 20,
        1.5,
        b.x + b.w - 22,
        b.y + 22,
        9
      );
      wtGrad.addColorStop(0, '#AEB5B9');
      wtGrad.addColorStop(1, '#5B6266');
      ctx.fillStyle = wtGrad;
      ctx.beginPath();
      ctx.arc(b.x + b.w - 22, b.y + 22, 8.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Roof stair bulkhead hatch with hinged handle
      ctx.fillStyle = '#4B5256';
      ctx.fillRect(b.x + 16, b.y + b.h - 24, 11, 9.5);
      ctx.strokeRect(b.x + 16, b.y + b.h - 24, 11, 9.5);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(b.x + 18, b.y + b.h - 22, 1.5, 5.5);
    }
  }

  // Battle damage scorch, structural fractures, rising smoke & embers
  if (b.hp < b.maxHp * 0.7) {
    ctx.fillStyle = 'rgba(18, 16, 14, 0.42)';
    ctx.beginPath();
    ctx.arc(b.x + b.w * 0.65, b.y + b.h * 0.4, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(24, 20, 18, 0.75)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(b.x + b.w * 0.45, b.y + 10);
    ctx.lineTo(b.x + b.w * 0.58, b.y + b.h * 0.45);
    ctx.lineTo(b.x + b.w * 0.42, b.y + b.h * 0.72);
    ctx.stroke();

    if (b.hp < b.maxHp * 0.48) {
      const fx = b.x + b.w * 0.62;
      const fy = b.y + b.h * 0.42;
      const flick = 0.45 + Math.sin(simTime * 13 + b.x) * 0.25;
      const fGrad = ctx.createRadialGradient(fx, fy, 1, fx, fy, 13);
      fGrad.addColorStop(0, `rgba(253, 224, 71, ${(flick * 0.75).toFixed(2)})`);
      fGrad.addColorStop(0.5, `rgba(234, 88, 12, ${flick.toFixed(2)})`);
      fGrad.addColorStop(1, 'rgba(234, 88, 12, 0)');
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.arc(fx, fy, 13, 0, Math.PI * 2);
      ctx.fill();

      for (let p = 0; p < 3; p++) {
        const ph = (simTime * 0.65 + p * 0.33 + b.x * 0.01) % 1;
        const sx = fx + Math.sin(simTime * 2.2 + p * 2) * 5 + ph * 8;
        const sy = fy - ph * 28;
        const sr = 6 + ph * 13;
        const sGrad = ctx.createRadialGradient(sx, sy, 1, sx, sy, sr);
        sGrad.addColorStop(0, `rgba(42, 38, 35, ${((1 - ph) * 0.58).toFixed(2)})`);
        sGrad.addColorStop(1, 'rgba(42, 38, 35, 0)');
        ctx.fillStyle = sGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Garrison sandbag window emplacements & capacity pips
  if (b.garrisonCapacity > 0 && !b.isCommandBase) {
    if (b.garrisonedSquadIds.length > 0 && b.kind !== 'BUNKER') {
      ctx.fillStyle = '#B8A47E';
      ctx.fillRect(b.x + b.w / 2 - 10, b.y + 4, 20, 4);
      ctx.fillRect(b.x + b.w / 2 - 10, b.y + b.h - 8, 20, 4);
    }
    for (let i = 0; i < b.garrisonCapacity; i++) {
      const filled = i < b.garrisonedSquadIds.length;
      ctx.fillStyle = filled ? (b.faction === 'FRIENDLY' ? '#3B82F6' : '#EF4444') : 'rgba(17,22,21,0.75)';
      ctx.fillRect(b.x + 8 + i * 14, b.y + b.h - 14, 10, 6);
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x + 8 + i * 14, b.y + b.h - 14, 10, 6);
    }
  }

  if (b.hp < b.maxHp) {
    const frac = b.hp / b.maxHp;
    ctx.fillStyle = 'rgba(17, 22, 21, 0.85)';
    ctx.fillRect(b.x, b.y - 9, b.w, 5);
    ctx.fillStyle = frac > 0.5 ? '#10B981' : frac > 0.25 ? '#F59E0B' : '#EF4444';
    ctx.fillRect(b.x, b.y - 9, b.w * frac, 5);
  }

  ctx.restore();
}

function renderSquad(
  ctx: CanvasRenderingContext2D,
  sq: Squad,
  isSelected: boolean,
  simTime: number,
  isSwimming = false
) {
  if (sq.garrisonBuildingId) return;

  const def = UNIT_DEFS[sq.type];
  const supState = getSuppressionState(sq.suppression);
  const baseColor = sq.faction === 'FRIENDLY' ? '#3B82F6' : '#EF4444';
  const uniformColor =
    sq.type === 'SPEC_OPS'
      ? '#292F36'
      : sq.faction === 'FRIENDLY'
      ? '#5A6A52'
      : '#674D43';
  const uniformShade =
    sq.type === 'SPEC_OPS'
      ? '#1A1F24'
      : sq.faction === 'FRIENDLY'
      ? '#3E4B38'
      : '#4A362F';
  const camoSpotColor =
    sq.type === 'SPEC_OPS'
      ? '#1E2429'
      : sq.faction === 'FRIENDLY'
      ? '#424F3C'
      : '#4E3931';
  const rigColor =
    sq.type === 'SPEC_OPS'
      ? '#464137'
      : sq.type === 'BUILDER'
      ? '#4B4536'
      : sq.faction === 'FRIENDLY'
      ? '#3B4536'
      : '#42322B';
  const helmetLight =
    sq.type === 'SPEC_OPS'
      ? '#3B4046'
      : sq.type === 'BUILDER'
      ? '#85775B'
      : sq.faction === 'FRIENDLY'
      ? '#56674F'
      : '#664D43';
  const helmetDark =
    sq.type === 'SPEC_OPS'
      ? '#1A1E22'
      : sq.type === 'BUILDER'
      ? '#524937'
      : sq.faction === 'FRIENDLY'
      ? '#313B2D'
      : '#3C2B25';
  const gloveColor = '#2F2C28';
  const skinColor = '#C9A282';
  const isMoving =
    sq.targetPos !== null &&
    (sq.order === 'MOVE' ||
      sq.order === 'ATTACK_MOVE' ||
      sq.order === 'GARRISON' ||
      sq.order === 'RETREAT' ||
      sq.order === 'CONSTRUCT');

  const unitScale = getUnitScale(sq.type);
  ctx.save();
  if (isSelected) {
    ctx.beginPath();
    ctx.arc(sq.x, sq.y, getUnitSelectRadius(sq.type), 0, Math.PI * 2);
    ctx.strokeStyle = '#60A5FA';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  // Heavy Cannon Ground Overpressure Blast Wave when tank/SPG/Stryker fires
  if (
    (sq.type === 'TANK' || sq.type === 'SPG' || sq.type === 'STRYKER') &&
    sq.recoilTimer > 0.14
  ) {
    const bt = 1 - (sq.recoilTimer - 0.14) / 0.16;
    const muzzleDist = (sq.type === 'SPG' ? 46 : 42) * unitScale;
    const mx = sq.x + Math.cos(sq.turretFacing) * muzzleDist;
    const my = sq.y + Math.sin(sq.turretFacing) * muzzleDist;
    const bRad = 10 + Math.max(0, bt) * 28;
    ctx.strokeStyle = `rgba(214, 198, 170, ${(Math.max(0, 1 - bt) * 0.45).toFixed(2)})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(mx, my, bRad, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (def.isVehicle) {
    ctx.translate(sq.x, sq.y);
    ctx.scale(unitScale, unitScale);
    ctx.translate(-sq.x, -sq.y);
  }

  if (sq.type === 'REAPER') {
    // MQ-9 Reaper Hunter-Killer UCAV Drone
    const bankRoll = sq.rollTilt ?? 0;
    const bank = bankRoll * 0.45 + (isMoving ? Math.sin(simTime * 1.4 + sq.x * 0.01) * 0.04 : Math.sin(simTime * 2.1) * 0.04);
    const hoverZ = Math.sin(simTime * 2.4 + sq.x * 0.01) * 1.8;

    // Far ground shadow
    ctx.save();
    ctx.translate(sq.x + 34, sq.y + 42);
    ctx.rotate(sq.facing + bank * 0.5);
    ctx.scale(1, 1 - Math.abs(bankRoll) * 0.35);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-3, -27, 5, 54);
    ctx.restore();

    // Drone Airframe
    ctx.save();
    ctx.translate(sq.x, sq.y - 8 + hoverZ);
    ctx.rotate(sq.facing + bank);
    ctx.scale(1, 1 - Math.abs(bankRoll) * 0.42);

    // High-speed wingtip condensation wisps
    if (sq.currentSpeed > 35) {
      const tipAlpha = Math.min(0.28, (sq.currentSpeed / 120) * 0.24);
      ctx.strokeStyle = `rgba(241, 245, 249, ${tipAlpha.toFixed(2)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-4.5, -28.2);
      ctx.lineTo(-24 - (sq.currentSpeed * 0.08), -28.6);
      ctx.moveTo(-4.5, 28.2);
      ctx.lineTo(-24 - (sq.currentSpeed * 0.08), 28.6);
      ctx.stroke();
    }

    // Long High-Aspect-Ratio Composite Wings (56px span) with Aileron Control Surface Seams
    const wingGrad = ctx.createLinearGradient(0, -28, 0, 28);
    if (sq.faction === 'FRIENDLY') {
      wingGrad.addColorStop(0, '#CBD5E1');
      wingGrad.addColorStop(0.5, '#94A3B8');
      wingGrad.addColorStop(1, '#64748B');
    } else {
      wingGrad.addColorStop(0, '#9E9689');
      wingGrad.addColorStop(0.5, '#78716C');
      wingGrad.addColorStop(1, '#57534E');
    }
    ctx.fillStyle = wingGrad;
    ctx.beginPath();
    ctx.moveTo(4, -3);
    ctx.lineTo(-1, -28.5);
    ctx.lineTo(-5.2, -28.5);
    ctx.lineTo(-4.2, -3);
    ctx.lineTo(-4.2, 3);
    ctx.lineTo(-5.2, 28.5);
    ctx.lineTo(-1, 28.5);
    ctx.lineTo(4, 3);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.52)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Wing flap/aileron hinge lines
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.26)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(-2.6, -26);
    ctx.lineTo(-2.2, -5);
    ctx.moveTo(-2.6, 26);
    ctx.lineTo(-2.2, 5);
    ctx.stroke();

    // 4 Underwing Pylons + AGM-114 Hellfire Missiles (cruciform fins + yellow warhead bands)
    for (const my of [-17, -11, 10, 16]) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(-2, my - 0.5, 4, 2.8);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-1, my, 9.5, 1.8);
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(5.2, my, 1.5, 1.8);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(7.4, my + 0.3, 1.0, 1.2);
    }

    // Wingtip strobe nav lights
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(-3, -28, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#10B981';
    ctx.beginPath();
    ctx.arc(-3, 28, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Upturned V-Tail Stabilizers with Ruddervator Seams
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#94A3B8' : '#78716C';
    ctx.beginPath();
    ctx.moveTo(-14, -2);
    ctx.lineTo(-22, -9.8);
    ctx.lineTo(-24.2, -8.6);
    ctx.lineTo(-19, -1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-14, 2);
    ctx.lineTo(-22, 9.8);
    ctx.lineTo(-24.2, 8.6);
    ctx.lineTo(-19, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sleek Bulbous Nose Composite Fuselage + Panel Seams
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#CBD5E1' : '#8A8175';
    ctx.beginPath();
    ctx.moveTo(22.5, 0);
    ctx.quadraticCurveTo(18, -4.8, 8, -4.4);
    ctx.lineTo(-20, -2.1);
    ctx.lineTo(-20, 2.1);
    ctx.lineTo(8, 4.4);
    ctx.quadraticCurveTo(18, 4.8, 22.5, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Dorsal Turboprop Air Intake Scoop
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-5, -1.5, 5.5, 3.0);
    ctx.fillStyle = '#475569';
    ctx.fillRect(-9, -1.2, 4.2, 2.4);

    // Dorsal SATCOM Radome Bulge + Specular Highlight
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#E2E8F0' : '#A8A29E';
    ctx.beginPath();
    ctx.ellipse(11, 0, 6.4, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.beginPath();
    ctx.ellipse(12, -0.7, 3.4, 0.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Chin MTS-B Multi-Spectral Targeting Ball
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(16.5, 0, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(17.7, -0.9, 1.3, 1.8);

    // Dorsal anti-collision strobe beacon
    const strobe = Math.sin(simTime * 6.2 + sq.x * 0.02);
    if (strobe > 0.84) {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
      ctx.beginPath();
      ctx.arc(-8, 0, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spinning 4-Blade Rear Pusher Propeller Disc + Blades
    const propPhase = Math.sin(simTime * 36 + sq.x);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-22, -7.5);
    ctx.lineTo(-22, 7.5);
    ctx.stroke();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-22, -6.5 * propPhase);
    ctx.lineTo(-22, 6.5 * propPhase);
    ctx.stroke();
    ctx.restore();
  } else if (sq.type === 'HELI') {
    // AH-64D/E Apache Longbow Attack Gunship
    const hoverZ = Math.sin(simTime * 3.1 + sq.x * 0.01) * 1.4;
    const speedNorm = Math.min(1, sq.currentSpeed / Math.max(1, def.speed));
    const heliRoll = sq.rollTilt ?? 0;
    const tilt = heliRoll * 0.3 + (isMoving ? 0.06 : Math.sin(simTime * 1.9) * 0.02);

    // Far-offset ground shadow indicating airborne altitude above trees/rooftops
    ctx.save();
    ctx.translate(sq.x + 28, sq.y + 34);
    ctx.rotate(sq.facing);
    ctx.scale(1 - speedNorm * 0.07, 1 - Math.abs(heliRoll) * 0.3);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 27, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(2, 0, 7, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.beginPath();
    ctx.arc(2, 0, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Gunship Airframe
    ctx.save();
    ctx.translate(sq.x, sq.y - 6 + hoverZ);
    ctx.rotate(sq.facing + tilt);
    ctx.scale(1 - speedNorm * 0.08, 1 - Math.abs(heliRoll) * 0.36);

    // Tail rotor (X-shaped quiet scissor rotor spinning at rear fin)
    const tailSpin = (simTime * 28) % (Math.PI * 2);
    ctx.fillStyle = '#2B302C';
    ctx.fillRect(-31, -1.2, 4, 2.4);
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.68)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-29, -6.8);
    ctx.lineTo(-29, 6.8);
    ctx.stroke();
    ctx.fillStyle = '#1E2420';
    ctx.fillRect(-30.5, -5.8 + Math.sin(tailSpin) * 1.8, 3, 2.5);
    ctx.fillRect(-30.5, 3.2 - Math.sin(tailSpin) * 1.8, 3, 2.5);

    // Horizontal tailplane stabilizer with endplate ribs
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#49523F' : '#4C443B';
    ctx.fillRect(-29.5, -7.2, 4.6, 14.4);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-29.5, -7.2, 4.6, 14.4);

    // Stub weapon wings + 19-tube M261 Hydra-70 rocket pods + quad AGM-114 Hellfire rails
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#515B45' : '#52493F';
    ctx.beginPath();
    ctx.moveTo(6, -5);
    ctx.lineTo(1, -19.2);
    ctx.lineTo(-5, -19.2);
    ctx.lineTo(-4, -5);
    ctx.lineTo(-4, 5);
    ctx.lineTo(-5, 19.2);
    ctx.lineTo(1, 19.2);
    ctx.lineTo(6, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner wing M261 19-tube rocket pods + wingtip Hellfire missiles + chaff/flare blocks
    for (const wy of [-14.2, 11.0]) {
      ctx.fillStyle = '#2A302B';
      ctx.fillRect(-3, wy, 9.8, 3.4);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(6.8, wy + 0.4, 1.5, 2.6);
      ctx.fillStyle = '#141716';
      ctx.fillRect(7.4, wy + 0.9, 0.7, 1.6);
    }
    for (const my of [-18.8, 17.3]) {
      ctx.fillStyle = '#1E2220';
      ctx.fillRect(-2, my, 10.8, 1.6);
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(5.6, my, 1.6, 1.6);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(7.8, my + 0.2, 0.9, 1.2);
    }

    // Twin T700 turbine nacelles with Black Hole IR exhaust suppressors & heat shimmer
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#3F4836' : '#423B33';
    ctx.fillRect(-6, -7.5, 13.5, 3.8);
    ctx.fillRect(-6, 3.7, 13.5, 3.8);
    ctx.fillStyle = '#111415';
    ctx.fillRect(7.2, -7.0, 1.6, 2.8);
    ctx.fillRect(7.2, 4.2, 1.6, 2.8);
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(-10.0, -6.9, 4.0, 2.8);
    ctx.fillRect(-10.0, 4.1, 4.0, 2.8);
    const shimmer = 0.14 + Math.sin(simTime * 22 + sq.y) * 0.06;
    ctx.fillStyle = `rgba(251, 146, 60, ${shimmer.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(-13.5, -5.5, 4.2, 1.4, 0, 0, Math.PI * 2);
    ctx.ellipse(-13.5, 5.5, 4.2, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Main Tandem Fuselage & Tail Boom + Panel Lines
    const heliGrad = ctx.createLinearGradient(0, -6, 0, 6);
    if (sq.faction === 'FRIENDLY') {
      heliGrad.addColorStop(0, '#687458');
      heliGrad.addColorStop(0.5, '#556047');
      heliGrad.addColorStop(1, '#3A4331');
    } else {
      heliGrad.addColorStop(0, '#6A6154');
      heliGrad.addColorStop(0.5, '#564E43');
      heliGrad.addColorStop(1, '#3C362E');
    }
    ctx.fillStyle = heliGrad;
    ctx.beginPath();
    ctx.moveTo(23.5, 0);
    ctx.lineTo(15, -5.0);
    ctx.lineTo(0, -5.6);
    ctx.lineTo(-28, -2.1);
    ctx.lineTo(-28, 2.1);
    ctx.lineTo(0, 5.6);
    ctx.lineTo(15, 5.0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // EFAB avionics cheek sponsons + whip comms antenna
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#47523B' : '#494238';
    ctx.fillRect(2, -6.6, 12, 1.4);
    ctx.fillRect(2, 5.2, 12, 1.4);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-14, 2);
    ctx.lineTo(-23, 5.5);
    ctx.stroke();

    // Tandem Stepped Armored Canopy Glass with Frame Struts & Cockpit MFD Glow
    ctx.fillStyle = '#13202E';
    ctx.beginPath();
    ctx.ellipse(10.5, 0, 7.6, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
    ctx.fillRect(8.5, -1.1, 1.8, 2.2);
    ctx.fillRect(13.2, -0.9, 1.6, 1.8);
    ctx.strokeStyle = '#2B302C';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(10.8, -2.6);
    ctx.lineTo(10.8, 2.6);
    ctx.stroke();
    ctx.fillStyle = 'rgba(147, 197, 253, 0.38)';
    ctx.beginPath();
    ctx.ellipse(12.2, -0.8, 4.2, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Nose TADS / PNVS Twin Target Acquisition Sensor Ball
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(22.5, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(23.8, -1.3, 1.4, 1.2);
    ctx.fillStyle = '#FDE047';
    ctx.fillRect(23.8, 0.2, 1.2, 1.0);
    ctx.restore();

    // Independent Chin M230 30mm Chain Gun Turret + Feed Chute
    const gunKick = sq.recoilTimer > 0 ? -1.8 * (sq.recoilTimer / 0.09) : 0;
    ctx.save();
    ctx.translate(sq.x + Math.cos(sq.facing) * 9, sq.y - 6 + hoverZ + Math.sin(sq.facing) * 9);
    ctx.rotate(sq.turretFacing);
    ctx.fillStyle = '#262B28';
    ctx.fillRect(-2, -2.4, 5, 4.8);
    ctx.strokeStyle = '#141716';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(13.5 + gunKick, 0);
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.fillRect(8 + gunKick, -1.5, 3, 3.0);
    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const mGlow = ctx.createRadialGradient(15.5, 0, 1, 15.5, 0, 22);
      mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
      mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(15.5, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.moveTo(14, -1.6);
      ctx.lineTo(24.5, 0);
      ctx.lineTo(14, 1.6);
      ctx.lineTo(16, 5.2);
      ctx.lineTo(13.5, 1.2);
      ctx.lineTo(16, -5.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(15, 0, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // High-Speed Spinning 4-Blade Main Rotor + Longbow Mast Radar Dome
    ctx.save();
    ctx.translate(sq.x, sq.y - 6 + hoverZ);
    ctx.scale(1 - speedNorm * 0.08, 1 - Math.abs(heliRoll) * 0.36);
    const rotorGrad = ctx.createRadialGradient(0, 0, 6, 0, 0, 28);
    rotorGrad.addColorStop(0, 'rgba(203, 213, 225, 0.04)');
    rotorGrad.addColorStop(0.78, 'rgba(203, 213, 225, 0.14)');
    rotorGrad.addColorStop(0.95, 'rgba(226, 232, 240, 0.26)');
    rotorGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
    ctx.fillStyle = rotorGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 28, 0, Math.PI * 2);
    ctx.fill();

    const mainAngle = (simTime * 22 + sq.x * 0.03) % (Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 23.5, mainAngle, mainAngle + 0.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 23.5, mainAngle + Math.PI, mainAngle + Math.PI + 0.9);
    ctx.stroke();

    ctx.rotate(mainAngle);
    for (let b = 0; b < 4; b++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = 'rgba(24, 28, 30, 0.74)';
      ctx.fillRect(2, -1.35, 25, 2.7);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.62)';
      ctx.fillRect(25, -1.25, 2.2, 2.5);
    }
    // AN/APG-78 Longbow Mast-Mounted Radome
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#49543D' : '#4B443B';
    ctx.beginPath();
    ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1E2421';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    ctx.beginPath();
    ctx.arc(-1.1, -1.1, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (sq.type === 'MLRS') {
    // M142 HIMARS 6x6 Armored Rocket Artillery
    const hullJitterX = isMoving ? Math.sin(simTime * 26) * 0.3 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 30) * 0.3 : 0;
    const treadStep = ((sq.trackPhase % 4) + 4) % 4;
    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 0.85, 1 - Math.abs(sq.rollTilt ?? 0) * 0.25);

    if (isMoving && Math.sin(simTime * 20) > 0.25) {
      ctx.fillStyle = 'rgba(62, 68, 72, 0.28)';
      ctx.beginPath();
      ctx.arc(-22, -8, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-21, -11, 48, 31);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fillRect(-18, -9, 43, 27);

    // 6x6 Off-road Tires (front, mid, rear) with CTIS hubs
    ctx.fillStyle = '#141617';
    for (const wx of [-17, -6, 10]) {
      ctx.fillRect(wx, -14.8, 7.8, 3.6);
      ctx.fillRect(wx, 11.2, 7.8, 3.6);
      ctx.fillStyle = '#33383B';
      for (let tx = wx + (treadStep % 3); tx < wx + 7.2; tx += 3) {
        ctx.fillRect(tx, -14.8, 1.1, 3.6);
        ctx.fillRect(tx, 11.2, 1.1, 3.6);
      }
      ctx.fillStyle = '#141617';
    }

    // FMTV Truck Flatbed Chassis + Outrigger Jacks
    ctx.fillStyle = '#252927';
    ctx.fillRect(-20, -11.5, 42, 23);
    // Spare tire stowed behind armored cab
    ctx.fillStyle = '#161819';
    ctx.beginPath();
    ctx.ellipse(2.5, -5.5, 2.2, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Heavy front bumper bull-bar & tow shackles
    ctx.fillStyle = '#1C201E';
    ctx.fillRect(21.8, -11, 2.4, 22);

    // Armored Forward Cab + Side Mirrors
    ctx.fillStyle = '#1E2421';
    ctx.fillRect(15, -13.5, 2.2, 2.0);
    ctx.fillRect(15, 11.5, 2.2, 2.0);
    const cabGrad = ctx.createLinearGradient(0, -11, 0, 11);
    if (sq.faction === 'FRIENDLY') {
      cabGrad.addColorStop(0, '#9B8F74');
      cabGrad.addColorStop(0.5, '#857A62');
      cabGrad.addColorStop(1, '#6A604C');
    } else {
      cabGrad.addColorStop(0, '#6B6358');
      cabGrad.addColorStop(0.5, '#595248');
      cabGrad.addColorStop(1, '#443E36');
    }
    ctx.fillStyle = cabGrad;
    ctx.fillRect(5, -11.5, 17, 23);
    // Cab roof hatch ring
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(10, -4.5, 3.1, 0, Math.PI * 2);
    ctx.stroke();

    // Split Armored Windshield + Wipers
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(14, -9.2, 4.5, 8.2);
    ctx.fillRect(14, 1.0, 4.5, 8.2);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
    ctx.fillRect(14.5, -8.7, 1.8, 7);
    ctx.fillRect(14.5, 1.5, 1.8, 7);
    // Headlights
    ctx.fillStyle = '#FEF9C3';
    ctx.fillRect(21, -10, 1.6, 3);
    ctx.fillRect(21, 7, 1.6, 3);

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-20, -11.5, 42, 23);
    ctx.restore();

    // Rotating 6-Tube 227mm GMLRS Launch Pod on Rear Deck
    const podKick = sq.recoilTimer > 0 ? -2.2 * (sq.recoilTimer / 0.34) : 0;
    ctx.save();
    ctx.translate(sq.x - Math.cos(sq.facing) * 7 + hullJitterX, sq.y - Math.sin(sq.facing) * 7 + hullJitterY);
    ctx.rotate(sq.turretFacing);

    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(-10, -8, 22, 18);
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#726953' : '#524B42';
    ctx.fillRect(-12 + podKick, -9.5, 22, 19);
    // Pod reloading hoist frame & top ribs
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(-8 + podKick, -8, 14, 2.2);
    ctx.fillRect(-8 + podKick, 5.8, 14, 2.2);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(-12 + podKick, -9.5, 22, 19);

    // 6-Tube Honeycomb Front Face (2 rows x 3 cols)
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(8.2 + podKick, -8, 2.4, 16);
    for (let row = -1; row <= 1; row++) {
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(9.0 + podKick, row * 5 - 1.6, 1.5, 3.2);
      ctx.fillStyle = '#334155';
      ctx.fillRect(9.6 + podKick, row * 5 - 1.1, 1.0, 2.2);
    }

    // Rocket Backblast & Launch Ignition Plume
    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const podGlow = ctx.createRadialGradient(-16 + podKick, 0, 2, -16 + podKick, 0, 34);
      podGlow.addColorStop(0, 'rgba(251, 146, 60, 0.65)');
      podGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = podGlow;
      ctx.beginPath();
      ctx.arc(-16 + podKick, 0, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(249, 115, 22, 0.88)';
      ctx.beginPath();
      ctx.moveTo(-12 + podKick, -2);
      ctx.lineTo(-34 + podKick, -10.5);
      ctx.lineTo(-34 + podKick, 10.5);
      ctx.lineTo(-12 + podKick, 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.moveTo(-12 + podKick, -1);
      ctx.lineTo(-24 + podKick, -4.5);
      ctx.lineTo(-24 + podKick, 4.5);
      ctx.lineTo(-12 + podKick, 1);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(12 + podKick, 0, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(11.5 + podKick, 0, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'IFV') {
    // M2A3 Bradley Tracked Infantry Fighting Vehicle
    const hullJitterX = isMoving ? Math.sin(simTime * 24) * 0.35 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 28) * 0.35 : 0;
    const recoilNorm = Math.max(0, Math.min(1, sq.recoilTimer / 0.12));
    const treadStep = ((sq.trackPhase % 5) + 5) % 5;

    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 0.9, 1 - Math.abs(sq.rollTilt ?? 0) * 0.26);

    if (isMoving && Math.sin(simTime * 21 + sq.x) > 0.25) {
      ctx.fillStyle = 'rgba(56, 62, 64, 0.28)';
      ctx.beginPath();
      ctx.arc(-22, -9, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-21, -13, 49, 34);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fillRect(-18, -11, 44, 30);

    // Animated Dual Caterpillar Treads + Front Drive Sprockets
    ctx.fillStyle = '#151718';
    ctx.fillRect(-20, -15.8, 41, 5.4);
    ctx.fillRect(-20, 10.4, 41, 5.4);
    ctx.fillStyle = '#323638';
    for (let lx = -19 + treadStep; lx < 20; lx += 5) {
      ctx.fillRect(lx, -15.8, 1.8, 5.4);
      ctx.fillRect(lx, 10.4, 1.8, 5.4);
    }

    // Tracked IFV Aluminum-Composite Hull
    const ifvGrad = ctx.createLinearGradient(0, -12, 0, 12);
    if (sq.faction === 'FRIENDLY') {
      ifvGrad.addColorStop(0, '#788463');
      ifvGrad.addColorStop(0.5, '#646F52');
      ifvGrad.addColorStop(1, '#4C553E');
    } else {
      ifvGrad.addColorStop(0, '#6B6256');
      ifvGrad.addColorStop(0.5, '#595146');
      ifvGrad.addColorStop(1, '#413B33');
    }
    ctx.fillStyle = ifvGrad;
    ctx.fillRect(-20, -12.5, 40, 25);

    // Side ERA Reactive Armor Tile Bricks
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#556045' : '#4B443B';
    for (let sx = -16; sx <= 12; sx += 7) {
      ctx.fillRect(sx, -14.8, 6.2, 2.8);
      ctx.fillRect(sx, 12.0, 6.2, 2.8);
      ctx.strokeStyle = 'rgba(0,0,0,0.42)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(sx, -14.8, 6.2, 2.8);
      ctx.strokeRect(sx, 12.0, 6.2, 2.8);
    }

    // Sloped Front Trim Vane, Bow Tow Shackles & Driver 3-Periscope Hatch
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(11, -10.5, 8, 21);
    ctx.fillStyle = '#313731';
    ctx.fillRect(19.5, -10, 2.2, 20);
    ctx.fillStyle = '#1E2420';
    ctx.fillRect(12, -7.5, 4.2, 5.8);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(15.4, -6.7, 1.3, 4.2);

    // Rear Troop Ramp Door Hinges & Stowage Fuel Cans
    ctx.fillStyle = '#313731';
    ctx.fillRect(-17.5, -7.5, 8, 15);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-17.5, -7.5, 8, 15);
    ctx.fillStyle = '#3F4B34';
    ctx.fillRect(-21.5, -10.5, 2.5, 4.5);
    ctx.fillRect(-21.5, 6.0, 2.5, 4.5);

    // Dual headlights
    ctx.fillStyle = '#FEF9C3';
    ctx.fillRect(19.5, -10.5, 1.4, 2.5);
    ctx.fillRect(19.5, 8.0, 1.4, 2.5);

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-20, -12.5, 40, 25);
    ctx.restore();

    // Bradley 2-Man Turret + 25mm M242 Bushmaster Autocannon + Side TOW Launcher Pod + Smoke Launchers
    const barrelKick = -recoilNorm * 4.2;
    ctx.save();
    ctx.translate(sq.x + Math.cos(sq.facing) * 2 + hullJitterX, sq.y + Math.sin(sq.facing) * 2 + hullJitterY);
    ctx.rotate(sq.turretFacing);

    // Turret-ring ambient occlusion shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(0, 1.8, 12.2, 10.6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const mGlow = ctx.createRadialGradient(32, 0, 2, 32, 0, 36);
      mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.48)');
      mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(32, 0, 36, 0, Math.PI * 2);
      ctx.fill();
    }

    // 25mm Bushmaster Fluted Chain Gun Barrel + Coaxial 7.62mm + carbon flash suppressor
    ctx.fillStyle = '#1C201E';
    ctx.fillRect(6 + barrelKick, -1.7, 24.5, 3.4);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(8 + barrelKick, -1.4, 20, 0.8);
    ctx.fillStyle = '#3B423D';
    ctx.fillRect(15 + barrelKick, -2.3, 6.5, 4.6);
    ctx.fillStyle = '#0D0E0F';
    ctx.fillRect(29 + barrelKick, -2.3, 2.8, 4.6);
    ctx.fillRect(9, 2.8, 7.5, 1.3);

    // Turret Body + NW armor edge highlight
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#6D7859' : '#635A4E';
    ctx.beginPath();
    ctx.moveTo(10, -6.5);
    ctx.lineTo(10, 6.5);
    ctx.lineTo(1, 9.8);
    ctx.lineTo(-10.5, 8.8);
    ctx.lineTo(-10.5, -8.8);
    ctx.lineTo(1, -9.8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.52)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 248, 225, 0.16)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-10, -8.3);
    ctx.lineTo(1, -9.3);
    ctx.lineTo(9.5, -6.2);
    ctx.stroke();

    // Smoke grenade dischargers
    ctx.fillStyle = '#272B29';
    ctx.fillRect(5, -10.4, 3.2, 1.6);
    ctx.fillRect(5, 8.8, 3.2, 1.6);

    // Side-Mounted Armored Twin-Tube BGM-71 TOW Launcher Box
    ctx.fillStyle = '#48523A';
    ctx.fillRect(-5, -13.6, 11.5, 4.4);
    ctx.strokeStyle = '#1E2420';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-5, -13.6, 11.5, 4.4);
    ctx.fillStyle = '#EAB308';
    ctx.fillRect(5.2, -12.8, 1.5, 1.3);
    ctx.fillRect(5.2, -10.9, 1.5, 1.3);

    // Commander Cupola + IBAS Armored Gunner Sight + Rear Bustle Basket
    ctx.fillStyle = '#2F3630';
    ctx.beginPath();
    ctx.arc(-2.5, 3, 3.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(2.5, -4.6, 3.8, 3.4);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(5.4, -4.1, 1.2, 2.4);
    ctx.strokeStyle = '#333934';
    ctx.lineWidth = 1.0;
    ctx.strokeRect(-12.5, -6, 2.2, 12);

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.moveTo(31 + barrelKick, -1.8);
      ctx.lineTo(44 + barrelKick, 0);
      ctx.lineTo(31 + barrelKick, 1.8);
      ctx.lineTo(34 + barrelKick, 6.5);
      ctx.lineTo(30.5 + barrelKick, 1.5);
      ctx.lineTo(34 + barrelKick, -6.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(33 + barrelKick, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(32 + barrelKick, 0, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'TANK') {
    // M1A2 SEP v3 Abrams Main Battle Tank
    const hullJitterX = isMoving ? Math.sin(simTime * 22) * 0.35 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 27) * 0.35 : 0;
    const recoilNorm = Math.max(0, Math.min(1, sq.recoilTimer / 0.28));
    const hullKickX = -Math.cos(sq.turretFacing) * recoilNorm * 2.2;
    const hullKickY = -Math.sin(sq.turretFacing) * recoilNorm * 2.2;

    // 1. Tank Tracked Hull Space
    ctx.save();
    ctx.translate(sq.x + hullJitterX + hullKickX, sq.y + hullJitterY + hullKickY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 1.15, 1 - Math.abs(sq.rollTilt ?? 0) * 0.25);

    // Turbine exhaust heat shimmer & track dust wake from rear deck when moving
    if (isMoving) {
      const dustW = 0.16 + Math.sin(simTime * 15 + sq.x * 0.02) * 0.06;
      ctx.fillStyle = `rgba(176, 162, 136, ${dustW.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(-28, -14, 7.5, 4.2, 0, 0, Math.PI * 2);
      ctx.ellipse(-28, 14, 7.5, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
      if (Math.sin(simTime * 18) > 0.3) {
        ctx.fillStyle = 'rgba(42, 46, 48, 0.32)';
        ctx.beginPath();
        ctx.arc(-28, -8, 4.5, 0, Math.PI * 2);
        ctx.arc(-28, 8, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Dual headlights beam
    const beam = ctx.createLinearGradient(23, 0, 74, 0);
    beam.addColorStop(0, 'rgba(254, 249, 195, 0.16)');
    beam.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(23, -11);
    ctx.lineTo(74, -24);
    ctx.lineTo(74, 24);
    ctx.lineTo(23, 11);
    ctx.closePath();
    ctx.fill();

    // Soft two-pass tank ambient occlusion & SE cast shadow
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(-24, -15, 56, 39);
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    ctx.fillRect(-21, -13, 51, 35);

    // Animated Caterpillar Treads + Front Drive Sprockets & Mudguards
    const treadStep = ((sq.trackPhase % 6) + 6) % 6;
    ctx.fillStyle = '#151718';
    ctx.fillRect(-24, -18, 48, 6.5);
    ctx.fillRect(-24, 11.5, 48, 6.5);
    ctx.fillStyle = '#323638';
    for (let lx = -23 + treadStep; lx < 22; lx += 6) {
      ctx.fillRect(lx, -18, 2.2, 6.5);
      ctx.fillRect(lx, 11.5, 2.2, 6.5);
    }
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#49523C' : '#413B33';
    ctx.fillRect(20, -18.5, 5, 7);
    ctx.fillRect(20, 11.5, 5, 7);
    ctx.fillStyle = '#1C1E1F';
    ctx.fillRect(23, -10, 2.2, 2.5);
    ctx.fillRect(23, 7.5, 2.2, 2.5);

    const tankGrad = ctx.createLinearGradient(0, -14, 0, 14);
    if (sq.faction === 'FRIENDLY') {
      tankGrad.addColorStop(0, '#727D5E');
      tankGrad.addColorStop(0.45, '#626D51');
      tankGrad.addColorStop(1, '#444D38');
    } else {
      tankGrad.addColorStop(0, '#6B6256');
      tankGrad.addColorStop(0.45, '#595146');
      tankGrad.addColorStop(1, '#3D372F');
    }
    ctx.fillStyle = tankGrad;
    ctx.fillRect(-23, -14, 46, 28);
    // NW sunlight bevel specular rim along composite armor top edge
    ctx.fillStyle = 'rgba(255, 248, 225, 0.14)';
    ctx.fillRect(-22.5, -13.5, 45, 1.4);

    // TUSK ERA Explosive Reactive Armor Side Skirt Blocks with Bolt Rivets
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#525C43' : '#4C453C';
    for (let sx = -19; sx <= 13; sx += 8) {
      ctx.fillRect(sx, -16.8, 6.8, 3.6);
      ctx.fillRect(sx, 13.2, 6.8, 3.6);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(sx, -16.8, 6.8, 1);
      ctx.fillRect(sx, 13.2, 6.8, 1);
      ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#525C43' : '#4C453C';
      ctx.strokeStyle = 'rgba(0,0,0,0.42)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(sx, -16.8, 6.8, 3.6);
      ctx.strokeRect(sx, 13.2, 6.8, 3.6);
    }

    // Sloped Front Composite Glacis + Braided Steel Tow Cable + Driver 3-Periscope Hatch
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(12, -12, 10, 24);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(22.5, -8.5);
    ctx.lineTo(15, -10.5);
    ctx.lineTo(15, 10.5);
    ctx.lineTo(22.5, 8.5);
    ctx.stroke();
    ctx.fillStyle = '#1E2420';
    ctx.fillRect(14, -4, 4.2, 8);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(17.5, -2.5, 1.3, 5);

    // Rear AGT1500 Turbine Intake/Exhaust Louvers & Mud Flaps
    ctx.fillStyle = '#202421';
    ctx.fillRect(-20, -10.5, 11, 21);
    ctx.strokeStyle = '#3E4640';
    ctx.lineWidth = 1;
    for (let ly = -8.5; ly <= 8.5; ly += 3.2) {
      ctx.beginPath();
      ctx.moveTo(-19, ly);
      ctx.lineTo(-10, ly);
      ctx.stroke();
    }
    ctx.fillStyle = '#384031';
    ctx.fillRect(-25.5, -10, 3, 7.5);
    ctx.fillRect(-25.5, 2.5, 3, 7.5);

    // Headlights & Taillights
    ctx.fillStyle = '#FEF9C3';
    ctx.fillRect(22, -11, 1.6, 3);
    ctx.fillRect(22, 8, 1.6, 3);
    if (!isMoving) {
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-23.5, -12, 1.5, 2.8);
      ctx.fillRect(-23.5, 9.2, 1.5, 2.8);
    }

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-23, -14, 46, 28);
    ctx.restore();

    // 2. Rotating Composite Wedge Turret + 120mm M256 Smoothbore Cannon + CROWS II
    const barrelKick = -recoilNorm * 8.0;
    ctx.save();
    ctx.translate(sq.x + hullJitterX + hullKickX, sq.y + hullJitterY + hullKickY);
    ctx.rotate(sq.turretFacing);

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const mGlow = ctx.createRadialGradient(40, 0, 2, 40, 0, 52);
      mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.58)');
      mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(40, 0, 52, 0, Math.PI * 2);
      ctx.fill();
    }

    // 120mm Barrel + Specular Tube Sheen + Bore Evacuator + Carbon Muzzle Tip + MRS Reference Sensor
    ctx.fillStyle = '#232825';
    ctx.fillRect(8 + barrelKick, -2.0, 29.5, 4.0);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(10 + barrelKick, -1.7, 25, 0.9);
    ctx.fillStyle = '#3A423B';
    ctx.fillRect(19 + barrelKick, -3.1, 7.2, 6.2);
    ctx.fillStyle = '#4E584F';
    ctx.fillRect(12 + barrelKick, -2.3, 1.4, 4.6);
    ctx.fillRect(29 + barrelKick, -2.3, 1.4, 4.6);
    ctx.fillStyle = '#0D0E0F';
    ctx.fillRect(36 + barrelKick, -2.8, 3.4, 5.6);
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(37.2 + barrelKick, -4.0, 1.2, 1.2); // MRS tip mast
    // Coaxial 7.62mm M240C
    ctx.fillStyle = '#111415';
    ctx.fillRect(11, 3.2, 7.5, 1.4);

    // Turret-ring ambient occlusion & SE drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.40)';
    ctx.beginPath();
    ctx.ellipse(-1, 2.2, 15.5, 12.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.moveTo(15, -7);
    ctx.lineTo(15, 11);
    ctx.lineTo(-14, 14);
    ctx.lineTo(-16, -9);
    ctx.closePath();
    ctx.fill();

    // Beveled Composite Wedge Turret
    const turGrad = ctx.createLinearGradient(-15, -12, 14, 12);
    if (sq.faction === 'FRIENDLY') {
      turGrad.addColorStop(0, '#7F8B69');
      turGrad.addColorStop(0.55, '#687356');
      turGrad.addColorStop(1, '#4C553F');
    } else {
      turGrad.addColorStop(0, '#786E60');
      turGrad.addColorStop(0.55, '#5E564B');
      turGrad.addColorStop(1, '#433D35');
    }
    ctx.fillStyle = turGrad;
    ctx.beginPath();
    ctx.moveTo(14.5, -7.5);
    ctx.lineTo(14.5, 7.5);
    ctx.lineTo(3, 12.2);
    ctx.lineTo(-14, 10.6);
    ctx.lineTo(-17, 5);
    ctx.lineTo(-17, -5);
    ctx.lineTo(-14, -10.6);
    ctx.lineTo(3, -12.2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // NW turret cheek specular bevel
    ctx.strokeStyle = 'rgba(255, 248, 225, 0.18)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(-14, -10.1);
    ctx.lineTo(3, -11.7);
    ctx.lineTo(14, -7.2);
    ctx.stroke();

    // Side Turret CIP Identification Chevron Panels + Bustle Rack Stowage
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(-10, -10.2, 8, 2.0);
    ctx.fillRect(-10, 8.2, 8, 2.0);
    ctx.strokeStyle = '#333934';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(-19, -8.2, 4.2, 16.4);
    ctx.fillStyle = '#4B553E';
    ctx.fillRect(-18.4, -6.2, 3.2, 5.2);
    ctx.fillStyle = '#71614A';
    ctx.fillRect(-18.4, 1, 3.2, 5.2);

    // 4-Tube Smoke Grenade Dischargers on Cheeks
    ctx.fillStyle = '#272B29';
    ctx.fillRect(3, -13.4, 4.4, 1.9);
    ctx.fillRect(3, 11.5, 4.4, 1.9);

    // Gunner Doghouse Primary Sight (GPS) with coated glass + Blowout Roof Panels
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(7.5, 4.2, 4.2, 3.2);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(10.8, 4.6, 1.1, 2.4);

    // Commander & Loader Cupolas
    ctx.fillStyle = '#313832';
    ctx.beginPath();
    ctx.arc(-4, -5.5, 4.3, 0, Math.PI * 2);
    ctx.arc(-4, 5.5, 3.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Scanning CITV Panoramic Sight
    const citvAngle = Math.sin(simTime * 1.1 + sq.x * 0.02) * 0.7;
    ctx.save();
    ctx.translate(3, -4.5);
    ctx.rotate(citvAngle);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-2, -2, 4.6, 4);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(1.8, -1.2, 1.3, 2.4);
    ctx.restore();

    // CROWS II / Commander .50 cal M2HB + Ammo Box
    ctx.fillStyle = '#3F4F35';
    ctx.fillRect(-4.5, -9.8, 3.4, 2.2);
    ctx.strokeStyle = '#141716';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(-4, -5.5);
    ctx.lineTo(5.8, -6.5);
    ctx.stroke();

    // Dual Whip Antennas
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(-13, 8);
    ctx.lineTo(-24, 13);
    ctx.moveTo(-13, -8);
    ctx.lineTo(-22, -12);
    ctx.stroke();

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.88)';
      ctx.beginPath();
      ctx.moveTo(39 + barrelKick, -2.5);
      ctx.lineTo(64 + barrelKick, 0);
      ctx.lineTo(39 + barrelKick, 2.5);
      ctx.closePath();
      ctx.ellipse(38 + barrelKick, -9.2, 3.4, 8.8, -0.35, 0, Math.PI * 2);
      ctx.ellipse(38 + barrelKick, 9.2, 3.4, 8.8, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(41 + barrelKick, 0, 11.5, -1.2, 1.2);
      ctx.stroke();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.ellipse(45 + barrelKick, 0, 8.2, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(41 + barrelKick, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'AA_TANK') {
    // M6 Linebacker / Gepard SPAAG Twin-Autocannon Air Defense Tank
    const hullJitterX = isMoving ? Math.sin(simTime * 25) * 0.35 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 29) * 0.35 : 0;
    const recoilNorm = Math.max(0, Math.min(1, sq.recoilTimer / 0.08));
    const treadStep = ((sq.trackPhase % 5) + 5) % 5;

    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 0.9, 1 - Math.abs(sq.rollTilt ?? 0) * 0.26);

    if (isMoving && Math.sin(simTime * 21) > 0.25) {
      ctx.fillStyle = 'rgba(56, 62, 64, 0.28)';
      ctx.beginPath();
      ctx.arc(-22, 0, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-21, -13, 49, 34);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fillRect(-18, -11, 44, 30);

    // Dual Caterpillar Treads
    ctx.fillStyle = '#151718';
    ctx.fillRect(-20, -16, 41, 5.2);
    ctx.fillRect(-20, 10.8, 41, 5.2);
    ctx.fillStyle = '#323638';
    for (let lx = -19 + treadStep; lx < 20; lx += 5) {
      ctx.fillRect(lx, -16, 1.8, 5.2);
      ctx.fillRect(lx, 10.8, 1.8, 5.2);
    }

    // Tracked Chassis + Side Skirts + Rear Engine Louvers
    const aaGrad = ctx.createLinearGradient(0, -12, 0, 12);
    if (sq.faction === 'FRIENDLY') {
      aaGrad.addColorStop(0, '#727D5E');
      aaGrad.addColorStop(0.5, '#5F6A4E');
      aaGrad.addColorStop(1, '#47503A');
    } else {
      aaGrad.addColorStop(0, '#6B6256');
      aaGrad.addColorStop(0.5, '#595146');
      aaGrad.addColorStop(1, '#413B33');
    }
    ctx.fillStyle = aaGrad;
    ctx.fillRect(-20, -12.5, 40, 25);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(11, -10.5, 8, 21);
    ctx.fillStyle = '#202421';
    ctx.fillRect(-18, -9, 7, 18);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(13, -4, 3.6, 8);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(16, -2.5, 1.0, 5);
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-20, -12.5, 40, 25);
    ctx.restore();

    // SPAAG Turret with Twin 35mm Autocannons, Stinger Pod, Ku Tracking Dish & Spinning Search Radar
    const kickA = -recoilNorm * 3.5;
    const kickB = -recoilNorm * 1.4;
    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.turretFacing);

    // Turret-ring ambient occlusion
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(-1, 1.5, 12.2, 11.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Twin 35mm Oerlikon barrels with ammunition chutes + muzzle velocity radar rings
    ctx.fillStyle = '#1C201E';
    ctx.fillRect(6 + kickA, -8.5, 25.5, 2.8);
    ctx.fillRect(6 + kickB, 5.7, 25.5, 2.8);
    ctx.fillStyle = '#475569';
    ctx.fillRect(16 + kickA, -9, 6, 3.8);
    ctx.fillRect(16 + kickB, 5.2, 6, 3.8);
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(30 + kickA, -9.2, 2.2, 4.2);
    ctx.fillRect(30 + kickB, 5.0, 2.2, 4.2);

    // Turret body
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#6D7859' : '#635A4E';
    ctx.beginPath();
    ctx.moveTo(9, -8);
    ctx.lineTo(9, 8);
    ctx.lineTo(-11, 9.5);
    ctx.lineTo(-11, -9.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Front Ku-Band Tracking Radar Dome
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(8.5, 0, 3.6, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Side Stinger AA Quad Launcher Pod
    ctx.fillStyle = '#3F4B34';
    ctx.fillRect(-5, -13.8, 11.5, 4.4);
    ctx.fillStyle = '#EAB308';
    ctx.fillRect(4.8, -13.0, 1.5, 2.8);

    // Spinning S-Band Search Radar Bar on Rear Turret Deck
    ctx.save();
    ctx.translate(-6, 0);
    ctx.rotate(simTime * 4.8);
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(-1.6, -7.8, 3.2, 15.6);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(0.8, -6.6, 1.3, 13.2);
    ctx.restore();

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const aaGlow = ctx.createRadialGradient(33 + kickA, 0, 2, 33 + kickA, 0, 28);
      aaGlow.addColorStop(0, 'rgba(125, 211, 252, 0.5)');
      aaGlow.addColorStop(1, 'rgba(125, 211, 252, 0)');
      ctx.fillStyle = aaGlow;
      ctx.beginPath();
      ctx.arc(33 + kickA, 0, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#BAE6FD';
      for (const [bx, by] of [
        [32 + kickA, -7.1],
        [32 + kickB, 7.1],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(bx - 1, by - 1.5);
        ctx.lineTo(bx + 10, by);
        ctx.lineTo(bx - 1, by + 1.5);
        ctx.lineTo(bx + 1.5, by + 5.2);
        ctx.lineTo(bx - 1, by + 1.2);
        ctx.lineTo(bx + 1.5, by - 5.2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(32 + kickA, -7.1, 2.0, 0, Math.PI * 2);
      ctx.arc(32 + kickB, 7.1, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'SPG') {
    // M109A7 Paladin 155mm Self-Propelled Howitzer
    const hullJitterX = isMoving ? Math.sin(simTime * 20) * 0.35 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 24) * 0.35 : 0;
    const recoilNorm = Math.max(0, Math.min(1, sq.recoilTimer / 0.35));
    const treadStep = ((sq.trackPhase % 6) + 6) % 6;

    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 1.1, 1 - Math.abs(sq.rollTilt ?? 0) * 0.24);

    if (isMoving && Math.sin(simTime * 19) > 0.25) {
      ctx.fillStyle = 'rgba(56, 62, 64, 0.28)';
      ctx.beginPath();
      ctx.arc(-25, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fillRect(-25, -14, 56, 37);
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    ctx.fillRect(-22, -12, 51, 33);

    // Treads
    ctx.fillStyle = '#151718';
    ctx.fillRect(-24, -17, 47, 5.8);
    ctx.fillRect(-24, 11.2, 47, 5.8);
    ctx.fillStyle = '#323638';
    for (let lx = -23 + treadStep; lx < 22; lx += 6) {
      ctx.fillRect(lx, -17, 2.1, 5.8);
      ctx.fillRect(lx, 11.2, 2.1, 5.8);
    }

    // Deployed hydraulic rear recoil spades when stationary/firing
    if (!isMoving) {
      ctx.fillStyle = '#3F4640';
      ctx.fillRect(-28.5, -13.5, 5.0, 6);
      ctx.fillRect(-28.5, 7.5, 5.0, 6);
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(-25.5, -11.5, 2.5, 2);
      ctx.fillRect(-25.5, 9.5, 2.5, 2);
    }

    // Long SPG Chassis + Forward Engine Louvers + Front Folding Travel Lock
    const spgGrad = ctx.createLinearGradient(0, -13, 0, 13);
    if (sq.faction === 'FRIENDLY') {
      spgGrad.addColorStop(0, '#968B70');
      spgGrad.addColorStop(0.5, '#7F755D');
      spgGrad.addColorStop(1, '#645B47');
    } else {
      spgGrad.addColorStop(0, '#6B6256');
      spgGrad.addColorStop(0.5, '#595146');
      spgGrad.addColorStop(1, '#413B33');
    }
    ctx.fillStyle = spgGrad;
    ctx.fillRect(-23, -13, 46, 26);

    ctx.fillStyle = '#202421';
    ctx.fillRect(10, -10, 10, 20);
    ctx.fillStyle = '#3F4640';
    ctx.fillRect(21.5, -4, 3, 8); // Travel lock cradle
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(14, -9.5, 3.8, 4.5);
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-23, -13, 46, 26);
    ctx.restore();

    // Rear-Offset Boxy 155mm Turret + Long Howitzer Barrel with Bore Evacuator & Muzzle Brake
    const barrelKick = -recoilNorm * 7.5;
    ctx.save();
    ctx.translate(sq.x - Math.cos(sq.facing) * 6 + hullJitterX, sq.y - Math.sin(sq.facing) * 6 + hullJitterY);
    ctx.rotate(sq.turretFacing);

    // Turret-ring ambient occlusion shadow
    ctx.fillStyle = 'rgba(0,0,0,0.36)';
    ctx.fillRect(-13.5, -10, 27, 24);

    // Twin hydraulic recuperator cylinders flanking gun root
    ctx.fillStyle = '#3F4640';
    ctx.fillRect(8 + barrelKick * 0.4, -4.8, 8, 2.0);
    ctx.fillRect(8 + barrelKick * 0.4, 2.8, 8, 2.0);

    // Extra-long 155mm M284 barrel + tube highlight + Bore Evacuator + carbon muzzle brake
    ctx.fillStyle = '#222624';
    ctx.fillRect(8 + barrelKick, -2.4, 34, 4.8);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(10 + barrelKick, -2.0, 28, 1.0);
    ctx.fillStyle = '#3B423D';
    ctx.fillRect(18 + barrelKick, -3.5, 7.2, 7.0);
    // Double-baffle slotted muzzle brake
    ctx.fillStyle = '#0D0E0F';
    ctx.fillRect(40 + barrelKick, -4.2, 5.8, 8.4);
    ctx.fillStyle = '#64748B';
    ctx.fillRect(42 + barrelKick, -4.2, 1.5, 8.4);

    // Boxy Armored Bustle Turret + NW bevel highlight + Commander Cupola + Panoramic Sight
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#8D8268' : '#5F574C';
    ctx.fillRect(-15, -11.5, 26, 23);
    ctx.fillStyle = 'rgba(255, 248, 225, 0.16)';
    ctx.fillRect(-14.5, -11, 25, 1.3);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-15, -11.5, 26, 23);
    ctx.fillStyle = '#2E3430';
    ctx.beginPath();
    ctx.arc(3, 5.5, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(4, -7.2, 3.6, 3.2);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(6.8, -6.6, 1.0, 2.0);
    ctx.strokeStyle = '#333934';
    ctx.strokeRect(-18.5, -8, 3.5, 16);

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const spgGlow = ctx.createRadialGradient(48 + barrelKick, 0, 2, 48 + barrelKick, 0, 48);
      spgGlow.addColorStop(0, 'rgba(253, 186, 116, 0.65)');
      spgGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = spgGlow;
      ctx.beginPath();
      ctx.arc(48 + barrelKick, 0, 48, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.moveTo(45 + barrelKick, -2.5);
      ctx.lineTo(68 + barrelKick, 0);
      ctx.lineTo(45 + barrelKick, 2.5);
      ctx.closePath();
      ctx.ellipse(42 + barrelKick, -9.5, 3.6, 9.2, -0.32, 0, Math.PI * 2);
      ctx.ellipse(42 + barrelKick, 9.5, 3.6, 9.2, 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.ellipse(50 + barrelKick, 0, 8.2, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(46 + barrelKick, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'STRYKER') {
    // M1128 Stryker MGS 8x8 Wheeled 105mm Mobile Gun System
    const hullJitterX = isMoving ? Math.sin(simTime * 27) * 0.3 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 31) * 0.3 : 0;
    const recoilNorm = Math.max(0, Math.min(1, sq.recoilTimer / 0.24));
    const treadStep = ((sq.trackPhase % 4) + 4) % 4;

    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 0.95, 1 - Math.abs(sq.rollTilt ?? 0) * 0.28);

    if (isMoving && Math.sin(simTime * 22) > 0.25) {
      ctx.fillStyle = 'rgba(56, 62, 64, 0.26)';
      ctx.beginPath();
      ctx.arc(-23, -8, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-22, -12, 50, 32);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fillRect(-19, -10, 45, 28);

    // 8x8 Off-road Tires (4 wheels per side) + CTIS hubs
    ctx.fillStyle = '#141617';
    for (const wx of [-19, -8, 3, 13]) {
      ctx.fillRect(wx, -14.8, 6.8, 3.6);
      ctx.fillRect(wx, 11.2, 6.8, 3.6);
      ctx.fillStyle = '#33383B';
      for (let tx = wx + (treadStep % 3); tx < wx + 6.5; tx += 3) {
        ctx.fillRect(tx, -14.8, 1.1, 3.6);
        ctx.fillRect(tx, 11.2, 1.1, 3.6);
      }
      ctx.fillStyle = '#141617';
    }

    // 3D Slatted RPG Bar-Cage Armor Skirts + Strut Ribbing
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-22.5, -13.8, 45, 27.6);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
    ctx.lineWidth = 0.7;
    for (let sx = -18; sx <= 18; sx += 6) {
      ctx.beginPath();
      ctx.moveTo(sx, -13.8);
      ctx.lineTo(sx, -11.5);
      ctx.moveTo(sx, 11.5);
      ctx.lineTo(sx, 13.8);
      ctx.stroke();
    }

    // Stryker 8x8 Sloped Hull + Roof Stowage Racks
    const strGrad = ctx.createLinearGradient(0, -12, 0, 12);
    if (sq.faction === 'FRIENDLY') {
      strGrad.addColorStop(0, '#788463');
      strGrad.addColorStop(0.5, '#646F52');
      strGrad.addColorStop(1, '#4C553E');
    } else {
      strGrad.addColorStop(0, '#6B6256');
      strGrad.addColorStop(0.5, '#595146');
      strGrad.addColorStop(1, '#413B33');
    }
    ctx.fillStyle = strGrad;
    ctx.fillRect(-21, -11.5, 42, 23);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(12, -9.5, 8, 19);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(13, -7, 3.8, 5.2);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(16, -6, 1.1, 3.2);
    // Rear jerry cans & roof hatches
    ctx.fillStyle = '#3F4B34';
    ctx.fillRect(-20, -9, 3, 5);
    ctx.fillRect(-20, 4, 3, 5);

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-21, -11.5, 42, 23);
    ctx.restore();

    // Unmanned Low-Profile Overhead 105mm M68A2 Gun Pod Turret + Autoloader Carousel Bustle
    const barrelKick = -recoilNorm * 6.5;
    ctx.save();
    ctx.translate(sq.x - Math.cos(sq.facing) * 2 + hullJitterX, sq.y - Math.sin(sq.facing) * 2 + hullJitterY);
    ctx.rotate(sq.turretFacing);

    // Turret-ring shadow + 105mm rifled barrel + bore evacuator + muzzle brake
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(-2, 1.4, 11.5, 7.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222624';
    ctx.fillRect(6 + barrelKick, -1.8, 30.5, 3.6);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(8 + barrelKick, -1.5, 25, 0.8);
    ctx.fillStyle = '#3B423D';
    ctx.fillRect(17 + barrelKick, -2.7, 6.8, 5.4);
    ctx.fillStyle = '#0D0E0F';
    ctx.fillRect(35 + barrelKick, -2.6, 3.2, 5.2);

    // Narrow overhead gun pod + rear autoloader drum bustle + pintle .50 cal
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#6D7859' : '#635A4E';
    ctx.fillRect(-13.5, -5.8, 21.5, 11.6);
    ctx.fillStyle = 'rgba(255, 248, 225, 0.14)';
    ctx.fillRect(-13, -5.3, 20.5, 1.0);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-13.5, -5.8, 21.5, 11.6);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(3.5, -4.5, 3.2, 2.4);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(5.8, -4.1, 0.9, 1.6);
    ctx.strokeStyle = '#141716';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-4, 4.5);
    ctx.lineTo(4, 4.5);
    ctx.stroke();

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const strGlow = ctx.createRadialGradient(40 + barrelKick, 0, 2, 40 + barrelKick, 0, 36);
      strGlow.addColorStop(0, 'rgba(254, 240, 138, 0.56)');
      strGlow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = strGlow;
      ctx.beginPath();
      ctx.arc(40 + barrelKick, 0, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 146, 60, 0.88)';
      ctx.beginPath();
      ctx.moveTo(37 + barrelKick, -2.0);
      ctx.lineTo(54 + barrelKick, 0);
      ctx.lineTo(37 + barrelKick, 2.0);
      ctx.closePath();
      ctx.ellipse(36 + barrelKick, -6.5, 2.8, 6.2, -0.32, 0, Math.PI * 2);
      ctx.ellipse(36 + barrelKick, 6.5, 2.8, 6.2, 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FEF9C3';
      ctx.beginPath();
      ctx.ellipse(41 + barrelKick, 0, 6.2, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(38 + barrelKick, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (sq.type === 'AMPHIB_APC') {
    // AAV-7A1 Amphibious Assault Carrier (swims rivers + Mk 19 40mm grenade turret)
    const swimBob = isSwimming ? Math.sin(simTime * 5.5 + sq.x * 0.03) * 1.1 : 0;
    const hullJitterX = isMoving && !isSwimming ? Math.sin(simTime * 22) * 0.35 : 0;
    const hullJitterY = isMoving && !isSwimming ? Math.cos(simTime * 26) * 0.35 : swimBob;
    const pitchSquat = 1 - Math.abs(sq.pitchTilt) * 0.6;
    const treadStep = ((sq.trackPhase % 5) + 5) % 5;

    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(pitchSquat, 1);

    // Buoyant Kelvin water wake V-ripples & dual waterjet foam when swimming
    if (isSwimming) {
      const wakePulse = (simTime * 22) % 16;
      const outerWake = (simTime * 22 + 8) % 16;
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.56)';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(23.5, 0);
      ctx.lineTo(-14 - wakePulse * 0.6, -21.5 - wakePulse * 0.45);
      ctx.moveTo(23.5, 0);
      ctx.lineTo(-14 - wakePulse * 0.6, 21.5 + wakePulse * 0.45);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.34)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(21, 0);
      ctx.lineTo(-16 - outerWake * 0.7, -25 - outerWake * 0.55);
      ctx.moveTo(21, 0);
      ctx.lineTo(-16 - outerWake * 0.7, 25 + outerWake * 0.55);
      ctx.stroke();
      if (isMoving) {
        ctx.fillStyle = 'rgba(240, 249, 255, 0.5)';
        ctx.beginPath();
        ctx.arc(-25.5, -7, 4 + Math.sin(simTime * 14) * 1.2, 0, Math.PI * 2);
        ctx.arc(-25.5, 7, 4 + Math.cos(simTime * 14) * 1.2, 0, Math.PI * 2);
        ctx.arc(-30.5, -8.5, 2.5 + Math.cos(simTime * 18) * 0.8, 0, Math.PI * 2);
        ctx.arc(-30.5, 8.5, 2.5 + Math.sin(simTime * 18) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.24)';
      ctx.fillRect(-23, -13, 51, 34);
      ctx.fillStyle = 'rgba(0,0,0,0.46)';
      ctx.fillRect(-20, -11, 46, 30);
    }

    // Tracked Hull Treads
    ctx.fillStyle = '#151718';
    ctx.fillRect(-22, -16, 44, 5.2);
    ctx.fillRect(-22, 10.8, 44, 5.2);
    ctx.fillStyle = '#323638';
    for (let lx = -21 + treadStep; lx < 21; lx += 5) {
      ctx.fillRect(lx, -16, 1.8, 5.2);
      ctx.fillRect(lx, 10.8, 1.8, 5.2);
    }

    // High-Freeboard Boat-Bow Amphibious Hull
    const aavGrad = ctx.createLinearGradient(0, -13, 0, 13);
    if (sq.faction === 'FRIENDLY') {
      aavGrad.addColorStop(0, '#5F6E56');
      aavGrad.addColorStop(0.5, '#4F5C47');
      aavGrad.addColorStop(1, '#3B4535');
    } else {
      aavGrad.addColorStop(0, '#6B6256');
      aavGrad.addColorStop(0.5, '#595146');
      aavGrad.addColorStop(1, '#413B33');
    }
    ctx.fillStyle = aavGrad;
    ctx.beginPath();
    ctx.moveTo(24.5, -7.5);
    ctx.lineTo(24.5, 7.5);
    ctx.lineTo(15, 13);
    ctx.lineTo(-22, 13);
    ctx.lineTo(-22, -13);
    ctx.lineTo(15, -13);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Deployed front hydro-plane bow vane when in water
    if (isSwimming) {
      ctx.fillStyle = '#364131';
      ctx.fillRect(24, -10.8, 3.4, 21.6);
    }

    // Bolted Applique EAAK side armor plates & rear troop roof hatches
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#434E3C' : '#4C453B';
    for (let px = -16; px <= 6; px += 11) {
      ctx.fillRect(px, -14.4, 9.5, 2.5);
      ctx.fillRect(px, 11.9, 9.5, 2.5);
    }
    ctx.fillStyle = '#2A302B';
    ctx.fillRect(-18, -8.2, 11.5, 7.2);
    ctx.fillRect(-18, 1.0, 11.5, 7.2);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(-18, -8.2, 11.5, 7.2);
    ctx.strokeRect(-18, 1.0, 11.5, 7.2);
    // Driver & troop commander vision blocks
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(16.5, -6, 1.5, 4);
    ctx.fillRect(16.5, 2, 1.5, 4);

    // Rear hydro-jet propulsion nozzles
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(-24, -9.2, 2.4, 5.2);
    ctx.fillRect(-24, 4.0, 2.4, 5.2);
    ctx.restore();

    // Up-Gunned Weapon Station: Mk 19 40mm Automatic Grenade Launcher + .50 cal M2HB
    const turretKick = sq.recoilTimer > 0 ? -2.4 * (sq.recoilTimer / 0.14) : 0;
    ctx.save();
    ctx.translate(sq.x + Math.cos(sq.facing) * 6 + hullJitterX, sq.y + Math.sin(sq.facing) * 6 + hullJitterY);
    ctx.rotate(sq.turretFacing);
    ctx.fillStyle = '#2B332C';
    ctx.beginPath();
    ctx.arc(0, 0, 7.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // Mk 19 40mm barrel + coaxial .50 cal barrel + optic + ammo box
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(4 + turretKick, -3.2, 14.5, 3.2);
    ctx.fillRect(4 + turretKick, 1.4, 17.5, 1.8);
    ctx.fillStyle = '#3F4F35';
    ctx.fillRect(-3.5, -6.8, 5.5, 3.2);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(2.5, -6.2, 1.4, 1.6);
    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const aavGlow = ctx.createRadialGradient(20 + turretKick, -1.5, 1, 20 + turretKick, -1.5, 20);
      aavGlow.addColorStop(0, 'rgba(253, 186, 116, 0.55)');
      aavGlow.addColorStop(1, 'rgba(253, 186, 116, 0)');
      ctx.fillStyle = aavGlow;
      ctx.beginPath();
      ctx.arc(20 + turretKick, -1.5, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.moveTo(18.5 + turretKick, -3.2);
      ctx.lineTo(29 + turretKick, -1.5);
      ctx.lineTo(18.5 + turretKick, 0.2);
      ctx.lineTo(21 + turretKick, 3.8);
      ctx.lineTo(18 + turretKick, -0.5);
      ctx.lineTo(21 + turretKick, -6.8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(19.5 + turretKick, -1.5, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (def.isVehicle) {
    // Oshkosh M-ATV / MaxxPro MRAP Gun Truck
    const hullJitterX = isMoving ? Math.sin(simTime * 29) * 0.35 : 0;
    const hullJitterY = isMoving ? Math.cos(simTime * 34) * 0.35 : 0;
    const treadStep = ((sq.trackPhase % 4) + 4) % 4;
    ctx.save();
    ctx.translate(sq.x + hullJitterX, sq.y + hullJitterY);
    ctx.rotate(sq.facing);
    ctx.scale(1 - Math.abs(sq.pitchTilt) * 0.9, 1 - Math.abs(sq.rollTilt ?? 0) * 0.3);

    const beam = ctx.createLinearGradient(18, 0, 66, 0);
    beam.addColorStop(0, 'rgba(254, 249, 195, 0.16)');
    beam.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(18, -9);
    ctx.lineTo(66, -21);
    ctx.lineTo(66, 21);
    ctx.lineTo(18, 9);
    ctx.closePath();
    ctx.fill();

    if (isMoving) {
      ctx.fillStyle = 'rgba(182, 166, 138, 0.22)';
      ctx.beginPath();
      ctx.arc(-22, -11, 4 + Math.sin(simTime * 16) * 1.2, 0, Math.PI * 2);
      ctx.arc(-22, 11, 4 + Math.cos(simTime * 16) * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(-19, -10, 44, 29);
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.fillRect(-16, -8, 39, 25);

    // Off-road treaded tires
    ctx.fillStyle = '#141617';
    ctx.fillRect(-16, -13.5, 9, 3.5);
    ctx.fillRect(6, -13.5, 9, 3.5);
    ctx.fillRect(-16, 10, 9, 3.5);
    ctx.fillRect(6, 10, 9, 3.5);
    ctx.fillStyle = '#33383B';
    for (let tx = -16 + treadStep; tx <= -8; tx += 3) {
      ctx.fillRect(tx, -13.5, 1.1, 3.5);
      ctx.fillRect(tx, 10, 1.1, 3.5);
      ctx.fillRect(tx + 22, -13.5, 1.1, 3.5);
      ctx.fillRect(tx + 22, 10, 1.1, 3.5);
    }

    // Heavy front winch bull-bar bumper & side mirrors
    ctx.fillStyle = '#26292B';
    ctx.fillRect(17, -9.5, 3.2, 19);
    ctx.fillStyle = '#1E2421';
    ctx.fillRect(8, -13.2, 2.0, 2.2);
    ctx.fillRect(8, 11.0, 2.0, 2.2);

    const hullGrad = ctx.createLinearGradient(0, -11, 0, 11);
    if (sq.faction === 'FRIENDLY') {
      hullGrad.addColorStop(0, '#9A8E74');
      hullGrad.addColorStop(0.5, '#867B63');
      hullGrad.addColorStop(1, '#6C624E');
    } else {
      hullGrad.addColorStop(0, '#6B6358');
      hullGrad.addColorStop(0.5, '#595248');
      hullGrad.addColorStop(1, '#443E36');
    }
    ctx.fillStyle = hullGrad;
    ctx.fillRect(-18, -11, 36, 22);

    // Hood cooling louvers
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (let lx = 10; lx <= 15; lx += 2) {
      ctx.fillRect(lx, -6.5, 1.2, 13);
    }

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 1.3;
    ctx.strokeRect(-18, -11, 36, 22);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-14, -9, 18, 18);

    // Split Armored Windshield
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(4.5, -8, 4.2, 7.2);
    ctx.fillRect(4.5, 0.8, 4.2, 7.2);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.fillRect(5, -7.5, 1.8, 6);
    ctx.fillRect(5, 1.3, 1.8, 6);

    // Rear spare wheel, red fuel jerry can, green water can & taillights
    ctx.fillStyle = '#181A1B';
    ctx.fillRect(-21.5, -4.5, 3.5, 9);
    ctx.fillStyle = '#7F1D1D';
    ctx.fillRect(-17.5, -9, 3, 4);
    ctx.fillStyle = '#4D5D3B';
    ctx.fillRect(-17.5, 5, 3, 4);
    if (!isMoving) {
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-18.5, -10.5, 1.5, 2.5);
      ctx.fillRect(-18.5, 8, 1.5, 2.5);
    }

    // Whip radio antenna
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-16, -9);
    ctx.lineTo(-24, -13);
    ctx.stroke();
    ctx.restore();

    // OGPK 360-deg Armored Gunner Turret + Transparent Armor Shield + M2 .50 cal
    const turretKick = sq.recoilTimer > 0 ? -2.2 * (sq.recoilTimer / 0.08) : 0;
    ctx.save();
    ctx.translate(sq.x - Math.cos(sq.facing) * 2 + hullJitterX, sq.y - Math.sin(sq.facing) * 2 + hullJitterY);
    ctx.rotate(sq.turretFacing);

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      const mGlow = ctx.createRadialGradient(24, 0, 2, 24, 0, 34);
      mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.45)');
      mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(24, 0, 34, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#252A2D';
    ctx.beginPath();
    ctx.arc(0, 0, 6.6, 0, Math.PI * 2);
    ctx.fill();
    // Armored ballistic glass gun shield
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(0, 0, 6.6, -1.3, 1.3);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.48)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.arc(0, 0, 7.6, -0.95, 0.95);
    ctx.stroke();

    ctx.fillStyle = helmetDark;
    ctx.beginPath();
    ctx.arc(-1.5, 0, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#36452E';
    ctx.fillRect(1 + turretKick, -5.5, 4.6, 3.1);
    ctx.strokeStyle = '#111415';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(1 + turretKick, 0);
    ctx.lineTo(22.5 + turretKick, 0);
    ctx.stroke();

    if (sq.soldiers[0]?.muzzleFlashTimer > 0) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      ctx.beginPath();
      ctx.moveTo(22.5 + turretKick, -1.6);
      ctx.lineTo(34 + turretKick, 0);
      ctx.lineTo(22.5 + turretKick, 1.6);
      ctx.lineTo(25 + turretKick, 6.2);
      ctx.lineTo(22 + turretKick, 1.2);
      ctx.lineTo(25 + turretKick, -6.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(24 + turretKick, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(23.5 + turretKick, 0, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    // Hyper-Detailed Photorealistic Modern Infantry Squads & Specialists
    const camoLight =
      sq.type === 'SPEC_OPS'
        ? '#353C44'
        : sq.faction === 'FRIENDLY'
        ? '#8B8768'
        : '#7E6A58';
    const camoDark =
      sq.type === 'SPEC_OPS'
        ? '#171B20'
        : sq.faction === 'FRIENDLY'
        ? '#394330'
        : '#402E27';

    sq.soldiers.forEach((sol, idx) => {
      const stance = sol.stanceBlend ?? (supState === 'PINNED' || sq.posture === 'PRONE' ? 1 : 0);
      const isProne = stance > 0.45;
      const isReloading = sq.reloadTimer > 0;
      const isFlinching = sol.flinchTimer > 0;
      const isThrowing = sol.actionTimer > 0;
      const isMedicHealing = sq.type === 'MEDIC' && sq.isHealing && !isMoving;
      const isBuilderWork =
        (sq.type === 'ENGINEER' || sq.type === 'BUILDER') &&
        (sq.isHealing || (sq.order === 'CONSTRUCT' && !isMoving));
      const isCombatJog = isMoving && sq.order === 'ATTACK_MOVE';
      const stride = isMoving ? Math.sin(simTime * (isProne ? 5.5 : isCombatJog ? 13 : 10.5) + idx * 2.1) : 0;
      const breathe = !isMoving && !isProne ? 1 + Math.sin(simTime * 2.4 + idx * 1.3) * 0.024 : 1;
      const bob = isMoving && !isProne ? 1 + Math.abs(stride) * 0.06 : breathe;
      const recoil = sol.muzzleFlashTimer > 0 ? -2.4 : 0;
      const kickRot = sol.muzzleFlashTimer > 0 ? -0.11 * Math.min(1, sol.muzzleFlashTimer / 0.1) : 0;
      const sway = isMoving || isReloading || isThrowing ? 0 : Math.sin(simTime * 1.9 + idx * 1.7) * 0.05;
      const marchYaw = isMoving && !isProne ? stride * 0.07 : 0;
      const cantAngle = isReloading ? -0.44 : isFlinching ? 0.24 : isThrowing ? -0.36 : 0;
      const headScan =
        !isMoving && !isReloading && !isThrowing && sol.muzzleFlashTimer <= 0
          ? Math.sin(simTime * 1.3 + idx * 2.4) * 0.16
          : 0;

      ctx.save();
      ctx.translate(sol.x, sol.y);
      ctx.rotate(sol.facing + sway + cantAngle + marchYaw + kickRot);
      ctx.scale(
        unitScale * bob * (isFlinching ? 0.9 : 1) * (1 + stance * 0.05),
        unitScale * (isFlinching ? 0.91 : 1) * (isMoving ? 1 : breathe) * (1 - stance * 0.06)
      );

      // Medic triage pulse or Engineer/Builder welding pulse on ground
      if ((isMedicHealing || isBuilderWork) && idx === 0) {
        const pulseA = 0.26 + Math.sin(simTime * 6.5) * 0.12;
        ctx.strokeStyle = isBuilderWork
          ? `rgba(251, 191, 36, ${pulseA.toFixed(2)})`
          : `rgba(52, 211, 153, ${pulseA.toFixed(2)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, 12.5 + Math.sin(simTime * 6.5) * 2, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Ground muzzle light bloom when firing
      if (sol.muzzleFlashTimer > 0) {
        const mGlow = ctx.createRadialGradient(14, 1.8, 1, 14, 1.8, 26);
        mGlow.addColorStop(0, 'rgba(254, 240, 138, 0.48)');
        mGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = mGlow;
        ctx.beginPath();
        ctx.arc(14, 1.8, 26, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft penumbra + directional soldier ground shadow (smoothly elongates with stanceBlend)
      const shX = 2.9 - stance * 3.9;
      const shRx = (isReloading || isMedicHealing || isBuilderWork ? 6.8 : 7.8) * (1 - stance) + 11.8 * stance;
      const shRy = 6.4 * (1 - stance) + 5.8 * stance;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(shX, 3.0, shRx, shRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.44)';
      ctx.beginPath();
      ctx.ellipse(shX - 0.5, 2.6, shRx * 0.9, shRy * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();

      // Articulated Anatomical Legs, Tactical Knee Pads, Drop-Leg Holster, Cargo Pockets & Laced Boots
      if (isProne) {
        const crawl = isMoving ? stride * 2.6 : 0;
        const legExt = 3.2 + stance * 4.6;
        ctx.fillStyle = uniformShade;
        ctx.beginPath();
        ctx.ellipse(-legExt + crawl, -2.8, 4.5, 1.8, -0.1, 0, Math.PI * 2);
        ctx.ellipse(-legExt - crawl, 2.8, 4.5, 1.8, 0.1, 0, Math.PI * 2);
        ctx.fill();
        // Polymer knee-pads
        ctx.fillStyle = '#252826';
        ctx.fillRect(-legExt - 1 + crawl, -3.6, 1.6, 1.6);
        ctx.fillRect(-legExt - 1 - crawl, 2.0, 1.6, 1.6);
        // Coyote/black laced boots
        ctx.fillStyle = sq.type === 'SPEC_OPS' ? '#1A1C1E' : '#4E3F2E';
        ctx.beginPath();
        ctx.ellipse(-(legExt + 4.4) + crawl, -2.9, 2.1, 1.5, 0, 0, Math.PI * 2);
        ctx.ellipse(-(legExt + 4.4) - crawl, 2.9, 2.1, 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (isMoving) {
        ctx.fillStyle = uniformShade;
        ctx.beginPath();
        ctx.ellipse(stride * 2.9, -2.9, 3.0, 1.65, 0, 0, Math.PI * 2);
        ctx.ellipse(-stride * 2.9, 2.9, 3.0, 1.65, 0, 0, Math.PI * 2);
        ctx.fill();
        // Drop-leg Safariland holster on right thigh + IFAK thigh rig on left
        ctx.fillStyle = '#1E211E';
        ctx.fillRect(-stride * 2.1 - 0.9, 3.8, 2.1, 1.4);
        ctx.fillStyle = '#333630';
        ctx.fillRect(stride * 2.1 - 0.8, -4.8, 1.8, 1.3);
        // Polymer knee-pads
        ctx.fillStyle = '#252826';
        ctx.fillRect(stride * 3.3 - 0.8, -3.6, 1.7, 1.4);
        ctx.fillRect(-stride * 3.3 - 0.8, 2.2, 1.7, 1.4);
        // Laced tactical boots
        ctx.fillStyle = sq.type === 'SPEC_OPS' ? '#1A1C1E' : '#4A3C2C';
        ctx.beginPath();
        ctx.ellipse(stride * 4.7, -2.9, 2.3, 1.4, 0, 0, Math.PI * 2);
        ctx.ellipse(-stride * 4.7, 2.9, 2.3, 1.4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (
        isReloading ||
        isMedicHealing ||
        isBuilderWork ||
        (sq.type === 'HMG' && sq.isSetup) ||
        (sq.type === 'MORTAR' && sq.isSetup)
      ) {
        ctx.fillStyle = uniformShade;
        ctx.beginPath();
        ctx.ellipse(3.1, -3.5, 2.8, 1.7, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#252826';
        ctx.fillRect(3.5, -4.3, 1.6, 1.4);
        ctx.fillStyle = sq.type === 'SPEC_OPS' ? '#1A1C1E' : '#4A3C2C';
        ctx.beginPath();
        ctx.ellipse(5.3, -3.4, 1.8, 1.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.translate(recoil + (isThrowing ? 2.4 : 0), 0);

      // Battle belt & rear dump pouch + tourniquet
      ctx.fillStyle = '#282C26';
      ctx.fillRect(-4.3, -4.8, 1.5, 9.6);
      ctx.fillStyle = '#1E221D';
      ctx.fillRect(-5.2, -3.8, 1.6, 2.4);

      // Role Backpack / Trauma Aid Pack / Pioneer Welding Cylinders / CamelBak Hydration
      if (
        sol.role === 'LEADER' ||
        sq.type === 'MEDIC' ||
        sq.type === 'ENGINEER' ||
        sq.type === 'BUILDER' ||
        sq.type === 'SPEC_OPS' ||
        sq.type === 'GRENADIER' ||
        sol.role === 'SAW_GUNNER' ||
        sq.type === 'ANTI_ARMOR' ||
        sq.type === 'ATGM_TEAM'
      ) {
        ctx.fillStyle =
          sq.type === 'MEDIC'
            ? '#364633'
            : sq.type === 'ENGINEER' || sq.type === 'BUILDER'
            ? '#383A30'
            : sq.type === 'SPEC_OPS'
            ? '#23282E'
            : '#2D352B';
        ctx.beginPath();
        ctx.ellipse(-5.4, 0, 2.6, 4.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 0.6;
        ctx.stroke();

        // Pack compression straps
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(-6.4, -3.0, 2.0, 0.7);
        ctx.fillRect(-6.4, 2.3, 2.0, 0.7);

        if (sq.type === 'MEDIC') {
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(-6.0, -1.8, 1.4, 3.6);
          ctx.fillRect(-7.0, -0.7, 3.4, 1.4);
          // Trauma shears + orange tourniquet strap
          ctx.fillStyle = '#DC2626';
          ctx.fillRect(-4.6, 3.0, 1.2, 1.2);
        } else if (sq.type === 'ENGINEER' || sq.type === 'BUILDER') {
          // Twin pressurized O2/Acetylene tanks + orange high-vis hazard strap
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.arc(-6.4, -1.7, 1.35, 0, Math.PI * 2);
          ctx.arc(-6.4, 1.7, 1.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#B91C1C';
          ctx.beginPath();
          ctx.arc(-6.4, 1.7, 0.75, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = sq.type === 'BUILDER' ? '#F97316' : '#F59E0B';
          ctx.fillRect(-5.1, -2.5, 1.1, 5.0);
        }
      } else {
        // Slim CamelBak Hydration Pack + insulated drinking hose over left shoulder
        ctx.fillStyle = '#333A2E';
        ctx.beginPath();
        ctx.ellipse(-4.8, 0, 1.7, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1E241C';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(-4.0, -2.6);
        ctx.lineTo(-0.5, -4.2);
        ctx.lineTo(1.8, -3.2);
        ctx.stroke();
      }

      // Organic Rounded Shoulders & Multi-Tone MultiCam Combat Shirt
      const bodyGrad = ctx.createLinearGradient(0, -6.6, 0, 6.6);
      bodyGrad.addColorStop(0, uniformColor);
      bodyGrad.addColorStop(0.58, uniformColor);
      bodyGrad.addColorStop(1, uniformShade);
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.ellipse(-0.4, 0, 4.3, 6.6, 0, 0, Math.PI * 2);
      ctx.fill();
      // Multi-tone MultiCam splotches (dark bark + khaki/tan + olive)
      ctx.fillStyle = camoSpotColor;
      ctx.beginPath();
      ctx.ellipse(-1.4, -3.2, 1.7, 2.1, 0.3, 0, Math.PI * 2);
      ctx.ellipse(0.3, 3.1, 1.9, 1.7, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = camoLight;
      ctx.beginPath();
      ctx.ellipse(-0.6, 3.8, 1.2, 1.1, 0.2, 0, Math.PI * 2);
      ctx.ellipse(-2.0, -0.5, 1.0, 1.3, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = camoDark;
      ctx.beginPath();
      ctx.ellipse(0.4, -4.1, 1.1, 0.9, 0.4, 0, Math.PI * 2);
      ctx.fill();

      // Shoulder Velcro IFF IR Glint Squares
      ctx.fillStyle = 'rgba(203, 213, 225, 0.32)';
      ctx.fillRect(-1.4, -5.8, 1.6, 0.9);
      ctx.fillRect(-1.4, 4.9, 1.6, 0.9);

      // JPC/AVS Plate Carrier Vest + Shoulder Straps + Laser-Cut MOLLE + 3 Curved Mag Pouches + PTT Mic
      ctx.fillStyle = rigColor;
      ctx.beginPath();
      ctx.ellipse(-0.3, 0, 3.3, 4.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      // Shoulder strap pads + nylon drag handle
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(-1.4, -4.3, 2.4, 1.1);
      ctx.fillRect(-1.4, 3.2, 2.4, 1.1);
      ctx.fillStyle = '#1C201E';
      ctx.fillRect(-3.6, -1.3, 0.9, 2.6);

      // Front MOLLE pouches or Grenadier 40mm brass shell bandolier
      if (sq.type === 'GRENADIER') {
        for (const gy of [-3.3, -1.4, 0.5, 2.4]) {
          ctx.fillStyle = '#2B302A';
          ctx.fillRect(1.5, gy - 0.1, 1.7, 1.6);
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(2.1, gy + 0.1, 1.1, 1.2);
        }
      } else {
        for (const py of [-3.4, -0.9, 1.6]) {
          ctx.fillStyle = 'rgba(0,0,0,0.38)';
          ctx.fillRect(1.7, py, 1.5, 1.9);
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(1.9, py + 0.3, 1.1, 0.5);
        }
      }
      // Shoulder PTT radio mic + glowing green/amber chem-light on chest
      ctx.fillStyle = '#111415';
      ctx.fillRect(0.6, -4.6, 1.4, 1.2);
      ctx.fillStyle = sq.type === 'MEDIC' ? '#34D399' : '#22C55E';
      ctx.fillRect(1.0, -4.2, 0.7, 0.5);

      // Textured 3D Ghillie Shoulder & Hood Drape for Recon Marksman
      if (sq.type === 'MARKSMAN') {
        ctx.fillStyle = '#4B5839';
        ctx.beginPath();
        ctx.ellipse(-2.5, 0, 4.1, 6.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#606D48';
        ctx.fillRect(-4.8, -4.8, 2.4, 1.7);
        ctx.fillRect(-3.9, 2.8, 2.5, 1.8);
        ctx.fillStyle = '#756F4A';
        ctx.fillRect(-5.6, -1.8, 2.2, 1.5);
        ctx.fillRect(-4.9, 0.6, 2.0, 1.4);
      }

      // Pioneer high-visibility construction shoulder harness
      if (sq.type === 'BUILDER') {
        ctx.fillStyle = '#F97316';
        ctx.fillRect(-1.7, -4.6, 2.5, 1.4);
        ctx.fillRect(-1.7, 3.2, 2.5, 1.4);
        ctx.fillStyle = '#FDE047';
        ctx.fillRect(-1.0, -4.4, 1.2, 1.0);
        ctx.fillRect(-1.0, 3.4, 1.2, 1.0);
      }

      // Articulated Anatomical Arms (Upper Arm -> Elbow Pads -> Forearm -> Tactical Gloves)
      const drawArm = (sx: number, sy: number, ex: number, ey: number, hx: number, hy: number) => {
        ctx.strokeStyle = uniformColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.45;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        // Tactical elbow pad
        ctx.fillStyle = '#252826';
        ctx.beginPath();
        ctx.arc(ex, ey, 1.05, 0, Math.PI * 2);
        ctx.fill();
        // Knuckle-reinforced Mechanix glove (or nitrile blue trauma glove for healing medic)
        ctx.fillStyle = isMedicHealing ? '#38BDF8' : gloveColor;
        ctx.beginPath();
        ctx.arc(hx, hy, 1.18, 0, Math.PI * 2);
        ctx.fill();
      };

      if (isThrowing) {
        drawArm(-0.2, -5.0, 3.6, -5.8, 8.8, -3.2);
        drawArm(-0.2, 5.0, 2.0, 4.2, 4.2, 2.2);
      } else if (isMedicHealing || isBuilderWork) {
        const pulse = Math.sin(simTime * 6.5) * 1.2;
        drawArm(-0.2, -4.8, 3.8, -4.4, 7.6 + pulse, -1.8);
        drawArm(-0.2, 4.8, 3.8, 4.4, 7.6 - pulse, 1.8);
        if (isMedicHealing && idx === 0) {
          // Handheld ruggedized triage field monitor / IV pack
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(6.2, -1.5, 3.2, 3.0);
          ctx.fillStyle = '#34D399';
          ctx.fillRect(6.7, -1.0, 2.2, 2.0);
        }
        if (isBuilderWork) {
          // Braided hose from pack to handheld arc-welder torch + sparks
          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(-5.5, 2.2);
          ctx.quadraticCurveTo(1.0, 5.8, 6.5, 1.4);
          ctx.stroke();
          ctx.strokeStyle = '#64748B';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(6.5, 1.4);
          ctx.lineTo(10.8, 0.2);
          ctx.stroke();
          if (Math.sin(simTime * 26 + idx * 2) > 0.05) {
            const arcGlow = ctx.createRadialGradient(11.4, 0, 0.5, 11.4, 0, 8.2);
            arcGlow.addColorStop(0, '#FFFFFF');
            arcGlow.addColorStop(0.45, 'rgba(125, 211, 252, 0.88)');
            arcGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
            ctx.fillStyle = arcGlow;
            ctx.beginPath();
            ctx.arc(11.4, 0, 8.2, 0, Math.PI * 2);
            ctx.fill();
            // Flying hot amber welding sparks
            ctx.strokeStyle = '#FDBA74';
            ctx.lineWidth = 0.9;
            for (let sp = 0; sp < 4; sp++) {
              const sa = simTime * 19 + sp * 1.6 + idx;
              const sr = 3.5 + ((simTime * 28 + sp * 3) % 7);
              ctx.beginPath();
              ctx.moveTo(11.4, 0);
              ctx.lineTo(11.4 + Math.cos(sa) * sr, Math.sin(sa) * sr);
              ctx.stroke();
            }
          }
        }
      } else if (isReloading) {
        const magMotion = Math.sin(simTime * 14) * 1.6;
        drawArm(-0.2, -4.8, 1.4, -3.6, 2.6, -1.0 + magMotion);
        drawArm(-0.2, 4.8, 2.4, 4.0, 4.4, 1.9);
      } else if (sq.type === 'MORTAR' && sq.isSetup && idx > 0) {
        const loadCycle = Math.sin(simTime * 3.5 + idx) * 1.5;
        drawArm(-0.2, -4.8, 3.5, -3.8, 7.4 + loadCycle, -0.8);
        drawArm(-0.2, 4.8, 3.2, 3.5, 6.8 + loadCycle, 1.0);
        // Fin-stabilized 81mm HE shell with brass fuze tip
        ctx.fillStyle = '#576148';
        ctx.fillRect(6.5 + loadCycle, -0.8, 2.6, 1.6);
        ctx.fillStyle = '#EAB308';
        ctx.fillRect(9.1 + loadCycle, -0.5, 0.8, 1.0);
      } else if (isMoving && !isProne && sq.order === 'MOVE') {
        drawArm(-0.2, -5.0, 2.0 - stride * 0.9, -4.4, 4.4 - stride * 2.0, -0.4);
        drawArm(-0.2, 5.0, 2.2 + stride * 0.8, 4.1, 4.1 + stride * 1.6, 2.0);
      } else {
        drawArm(-0.2, -5.0, 3.0, -3.2, 5.8, 0.6);
        drawArm(-0.2, 5.0, 2.4, 3.8, 4.1, 2.1);
      }

      // Detailed Role Weapon Systems
      const isSaw = sol.role === 'SAW_GUNNER';
      const isAt = sq.type === 'ANTI_ARMOR';
      const isAtgm = sq.type === 'ATGM_TEAM';
      const isBreacher = sq.type === 'BREACHER';
      const isDmr = sq.type === 'MARKSMAN';
      const isSpecOps = sq.type === 'SPEC_OPS';
      const isHmg = sq.type === 'HMG';
      const isMortar = sq.type === 'MORTAR';
      const isGren = sq.type === 'GRENADIER';

      // Ballistic Entry Shield on Breachers (reinforced armor, viewport glass, LED strobe)
      if (isBreacher && idx === 0) {
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(4.8, -6.6, 3.4, 11.0);
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 0.95;
        ctx.strokeRect(4.8, -6.6, 3.4, 11.0);
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(5.6, -3.6, 1.6, 4.8);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(6.8, -5.8, 1.0, 1.2);
      }

      if (isHmg && sq.isSetup) {
        // Heavy M3 Tripod + T&E legs + Olive 200rd ammo box + shimmering linked brass belt
        ctx.strokeStyle = '#2B3033';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(6.5, 1.8);
        ctx.lineTo(12.2, -5.2);
        ctx.moveTo(6.5, 1.8);
        ctx.lineTo(12.2, 8.4);
        ctx.moveTo(6.5, 1.8);
        ctx.lineTo(1.8, 1.8);
        ctx.stroke();
        ctx.fillStyle = '#3F4D32';
        ctx.fillRect(2, -4.4, 4.4, 3.4);
        const beltShake = sol.muzzleFlashTimer > 0 ? Math.sin(simTime * 55) * 0.7 : 0;
        ctx.strokeStyle = '#EAB308';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(4.2, -1.2);
        ctx.lineTo(5.2 + beltShake, 1.6);
        ctx.stroke();
      }
      if (isMortar && sq.isSetup && idx === 0) {
        const mortarKick = sol.muzzleFlashTimer > 0 ? -2.2 : 0;
        // Ribbed heavy circular baseplate
        ctx.fillStyle = '#262A2C';
        ctx.beginPath();
        ctx.arc(7, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        // Bipod legs & traversing crank
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(11.4, -4.0);
        ctx.moveTo(9, 0);
        ctx.lineTo(11.4, 4.0);
        ctx.stroke();
        // 81mm Tube
        ctx.strokeStyle = '#181B1A';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(4 + mortarKick, 0);
        ctx.lineTo(12.8 + mortarKick, 0);
        ctx.stroke();
      }

      const barrelLen = isDmr || isHmg || isSaw ? 15.2 : isAt || isAtgm ? 13.8 : isSpecOps ? 12.6 : 11.4;
      if ((!isMortar || !sq.isSetup) && !isMedicHealing && !isBuilderWork) {
        if (isAt || isAtgm) {
          // Tubular AT4 / FGM-148 Javelin fiberglass launcher + venturi rear cone
          ctx.fillStyle = '#445227';
          ctx.fillRect(-5.8, 0.2, 18.8, 3.3);
          ctx.fillStyle = '#1F2421';
          ctx.fillRect(-6.8, -0.2, 1.8, 4.1);
          ctx.fillRect(12.2, -0.1, 1.5, 3.9);
        } else {
          // Realistic Firearm Silhouette: Adjustable Buttstock + Receiver + Curved Magazine + Slotted Rail + Barrel
          ctx.fillStyle = '#16191A';
          ctx.fillRect(-0.5, 0.9, 3.2, 1.8); // Buttstock
          ctx.fillStyle = '#24292B';
          ctx.fillRect(2.4, 0.7, 4.6, 2.1); // Upper/Lower Receiver
          // Curved 30rd PMAG / M249 Box / Shotgun Side-saddle
          ctx.fillStyle = isBreacher ? '#B91C1C' : '#31373A';
          ctx.fillRect(4.4, 2.5, 1.8, 1.9);
          // M-LOK Slotted Handguard + Barrel
          ctx.fillStyle = '#1F2426';
          ctx.fillRect(6.8, 1.0, 3.6, 1.5);
          ctx.strokeStyle = '#121415';
          ctx.lineWidth = isHmg || isSaw ? 2.1 : 1.5;
          ctx.beginPath();
          ctx.moveTo(7.0, 1.75);
          ctx.lineTo(barrelLen, 1.75);
          ctx.stroke();
        }

        // Holographic optic / PEQ-15 laser box on rifles, spec-ops, breachers & engineers
        if (!isAt && !isAtgm && !isHmg && !isDmr) {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(3.4, 0.4, 2.4, 1.4);
          ctx.fillStyle = '#262B28';
          ctx.fillRect(7.4, 0.5, 1.8, 1.4);
        }
        // FGM-148 Javelin CLU thermal optic + launch end-cap + backblast
        if (isAtgm && idx === 0) {
          ctx.fillStyle = '#3F4F35';
          ctx.fillRect(1.5, -1.8, 5.4, 3.3);
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(6.0, -1.1, 1.3, 2.0);
          ctx.fillStyle = '#EAB308';
          ctx.fillRect(11.2, -0.1, 2.2, 3.9);
          if (sol.muzzleFlashTimer > 0) {
            ctx.fillStyle = 'rgba(249, 115, 22, 0.86)';
            ctx.beginPath();
            ctx.moveTo(-6.5, 1.8);
            ctx.lineTo(-17, -2.8);
            ctx.lineTo(-17, 6.4);
            ctx.closePath();
            ctx.fill();
          }
        }
        // Spec-Ops suppressed MK18 barrel + subtle green IR aiming laser beam
        if (isSpecOps) {
          ctx.fillStyle = '#2B3030';
          ctx.fillRect(9.2, 0.9, 4.4, 1.8);
          if (!isMoving) {
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.moveTo(barrelLen, 1.7);
            ctx.lineTo(barrelLen + 28, 1.7);
            ctx.stroke();
          }
        }
        // Underbarrel M320 40mm Launcher tube on Grenadiers
        if (isGren) {
          ctx.fillStyle = '#334155';
          ctx.fillRect(5.6, 2.3, 4.8, 1.9);
        }
        if (isAt) {
          ctx.fillStyle = '#EAB308';
          ctx.fillRect(7.5, 0.3, 2.1, 3.1);
          if (sol.muzzleFlashTimer > 0) {
            ctx.fillStyle = 'rgba(249, 115, 22, 0.80)';
            ctx.beginPath();
            ctx.moveTo(-6.5, 1.8);
            ctx.lineTo(-15, -1.6);
            ctx.lineTo(-15, 5.2);
            ctx.closePath();
            ctx.fill();
          }
        }
        if (isSaw) {
          // M249 green 200rd ammo drum + carrying handle
          ctx.fillStyle = '#3F4F35';
          ctx.fillRect(3.4, 2.6, 3.8, 2.9);
          ctx.fillStyle = '#EAB308';
          ctx.fillRect(4.8, 2.1, 1.3, 0.8);
        }
        if (isDmr) {
          // Large sniper variable optic + suppressor + folded Harris bipod legs
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(2.8, 0.2, 5.4, 2.0);
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(7.6, 0.5, 0.9, 1.4);
          ctx.fillStyle = '#272C2B';
          ctx.fillRect(11.6, 0.9, 4.4, 1.7);
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(10.0, 2.2);
          ctx.lineTo(13.2, 3.2);
          ctx.stroke();
        }
      }

      // Head, Peltor Ear-Pro Cups & Detailed Ops-Core Helmet (with scanning head-turn)
      ctx.save();
      ctx.rotate(headScan);
      // Peltor ComTac tactical ear-pro cups + boom mic
      ctx.fillStyle = sq.type === 'BUILDER' ? '#D97706' : '#1E2220';
      ctx.fillRect(-1.6, -5.1, 3.2, 1.4);
      ctx.fillRect(-1.6, 3.7, 3.2, 1.4);

      const helmGrad = ctx.createRadialGradient(-1.4, -1.4, 0.6, 0, 0, 4.5);
      helmGrad.addColorStop(0, helmetLight);
      helmGrad.addColorStop(1, helmetDark);
      ctx.fillStyle = helmGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 0.85;
      ctx.stroke();

      // Helmet ARC accessory side rails
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-1.2, -4.1);
      ctx.lineTo(1.8, -3.7);
      ctx.moveTo(-1.2, 4.1);
      ctx.lineTo(1.8, 3.7);
      ctx.stroke();

      // Rear helmet battery counterweight pack + top IR strobe puck
      ctx.fillStyle = '#1E2220';
      ctx.fillRect(-4.6, -1.6, 1.4, 3.2);
      ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#38BDF8' : '#F87171';
      ctx.fillRect(-1.2, -0.7, 1.2, 1.4);

      // Ballistic protective goggles / welding visor on Builder when welding
      if (isBuilderWork) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(2.4, -2.5, 2.2, 5.0);
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(3.6, -1.8, 0.8, 3.6);
      } else {
        // Helmet Wilcox NVG shroud + quad/dual night-vision optics
        ctx.fillStyle = '#1C211F';
        ctx.fillRect(2.8, -1.2, 1.8, 2.4);
        if (isSpecOps) {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(3.6, -2.9, 1.8, 1.1);
          ctx.fillRect(3.6, -1.4, 1.8, 1.1);
          ctx.fillRect(3.6, 0.3, 1.8, 1.1);
          ctx.fillRect(3.6, 1.8, 1.8, 1.1);
          ctx.fillStyle = '#34D399';
          ctx.fillRect(5.2, -2.6, 0.65, 0.65);
          ctx.fillRect(5.2, 1.95, 0.65, 0.65);
        } else if (isDmr || isGren || sol.role === 'LEADER') {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(3.5, -2.0, 1.6, 1.3);
          ctx.fillRect(3.5, 0.7, 1.6, 1.3);
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(4.8, -1.7, 0.5, 0.7);
          ctx.fillRect(4.8, 1.0, 0.5, 0.7);
        }
      }
      ctx.restore();

      // Squad Leader PRC-152 whip antenna
      if (sol.role === 'LEADER') {
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-5.2, -3);
        ctx.lineTo(-10.5, -6.5);
        ctx.stroke();
      }

      if (sol.bleeding) {
        ctx.fillStyle = '#EF4444';
        ctx.beginPath();
        ctx.arc(-4.8, 0, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Muzzle flash starburst + spent brass casing ejection glint
      if (sol.muzzleFlashTimer > 0 && !(isMortar && sq.isSetup)) {
        const flashReach = isSaw || isHmg ? 9.5 : isBreacher ? 8.5 : isSpecOps ? 5.2 : 7.4;
        const sideFlare = isSaw || isHmg ? 4.8 : isBreacher ? 4.2 : 3.5;
        ctx.fillStyle = isSpecOps ? 'rgba(253, 224, 71, 0.72)' : 'rgba(251, 146, 60, 0.88)';
        ctx.beginPath();
        ctx.moveTo(barrelLen, 0.5);
        ctx.lineTo(barrelLen + flashReach, 1.8);
        ctx.lineTo(barrelLen, 3.1);
        ctx.lineTo(barrelLen + 1.8, 1.8 + sideFlare);
        ctx.lineTo(barrelLen - 0.3, 1.8);
        ctx.lineTo(barrelLen + 1.8, 1.8 - sideFlare);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FEF08A';
        ctx.beginPath();
        ctx.arc(barrelLen + 1.6, 1.8, isSaw ? 2.8 : 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(barrelLen + 1.0, 1.8, 1.15, 0, Math.PI * 2);
        ctx.fill();
        if (!isAt && !isAtgm) {
          const ej = (0.12 - Math.min(0.12, sol.muzzleFlashTimer)) * 34;
          ctx.save();
          ctx.translate(4.2 - ej * 0.3, 3.8 + ej);
          ctx.rotate(ej * 0.6);
          ctx.fillStyle = '#FACC15';
          ctx.fillRect(-0.7, -0.4, 1.4, 0.8);
          ctx.restore();
        }
      }
      ctx.restore();
    });
  }
  // Rising Engine Fire & Dark Smoke Plumes on Heavily Damaged Vehicles (<45% HP)
  if (def.isVehicle && sq.soldiers[0] && sq.soldiers[0].hp < sq.soldiers[0].maxHp * 0.45) {
    const ex = sq.x - Math.cos(sq.facing) * 14;
    const ey = sq.y - Math.sin(sq.facing) * 14;
    const flick = 0.4 + Math.sin(simTime * 15 + sq.x) * 0.25;
    const ember = ctx.createRadialGradient(ex, ey, 1, ex, ey, 9);
    ember.addColorStop(0, `rgba(253, 224, 71, ${(flick * 0.7).toFixed(2)})`);
    ember.addColorStop(0.55, `rgba(249, 115, 22, ${flick.toFixed(2)})`);
    ember.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = ember;
    ctx.beginPath();
    ctx.arc(ex, ey, 9, 0, Math.PI * 2);
    ctx.fill();
    for (let p = 0; p < 3; p++) {
      const ph = (simTime * 0.78 + p * 0.33 + sq.x * 0.01) % 1;
      const sx = ex + Math.sin(simTime * 3 + p * 2.1) * 4 + ph * 6;
      const sy = ey - ph * 24;
      const sr = 5 + ph * 11;
      const sGrad = ctx.createRadialGradient(sx, sy, 1, sx, sy, sr);
      sGrad.addColorStop(0, `rgba(38, 34, 32, ${((1 - ph) * 0.62).toFixed(2)})`);
      sGrad.addColorStop(1, 'rgba(38, 34, 32, 0)');
      ctx.fillStyle = sGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function renderSquadBadge(ctx: CanvasRenderingContext2D, sq: Squad, isSelected: boolean) {
  const def = UNIT_DEFS[sq.type];
  const supState = getSuppressionState(sq.suppression);
  const teamColor = sq.faction === 'FRIENDLY' ? '#3B82F6' : '#EF4444';

  const bx = sq.x;
  const by =
    sq.y -
    (sq.type === 'HELI' || sq.type === 'REAPER'
      ? 42
      : sq.type === 'TANK' || sq.type === 'SPG'
      ? 35
      : sq.type === 'IFV' ||
        sq.type === 'AA_TANK' ||
        sq.type === 'STRYKER' ||
        sq.type === 'AMPHIB_APC' ||
        sq.type === 'MLRS'
      ? 30
      : def.isVehicle
      ? 24
      : 18);

  ctx.save();
  const w =
    sq.type === 'TANK' || sq.type === 'HELI' || sq.type === 'SPG' || sq.type === 'REAPER'
      ? 44
      : sq.type === 'AA_TANK' ||
        sq.type === 'IFV' ||
        sq.type === 'STRYKER' ||
        sq.type === 'AMPHIB_APC' ||
        sq.type === 'MLRS'
      ? 38
      : def.isVehicle
      ? 32
      : 28;
  const h = 4;

  const totalHp = sq.soldiers.reduce((s, sol) => s + sol.hp, 0);
  const maxHp = def.squadSize * def.hpPerSoldier;
  const hpFrac = Math.max(0, Math.min(1, totalHp / maxHp));

  // Slim faction-coded health bar (zero text/name words)
  ctx.fillStyle = 'rgba(12, 16, 15, 0.85)';
  ctx.fillRect(bx - w / 2 - 1, by - h / 2 - 1, w + 2, h + 2);

  // Left faction indicator cap
  ctx.fillStyle = teamColor;
  ctx.fillRect(bx - w / 2, by - h / 2, 3, h);

  // Health fill
  const barX = bx - w / 2 + 4;
  const barW = w - 4;
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(barX, by - h / 2, barW, h);
  ctx.fillStyle = hpFrac > 0.5 ? '#10B981' : hpFrac > 0.25 ? '#F59E0B' : '#EF4444';
  ctx.fillRect(barX, by - h / 2, barW * hpFrac, h);

  if (isSelected) {
    ctx.strokeStyle = '#93C5FD';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - w / 2 - 1.5, by - h / 2 - 1.5, w + 3, h + 3);
  }

  // Gold veterancy chevrons above bar (word-free)
  if (sq.veterancy > 0) {
    const ranks = Math.min(3, sq.veterancy);
    const spacing = 7;
    const startX = bx - ((ranks - 1) * spacing) / 2;
    const cy = by - 6.5;
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < ranks; i++) {
      const cx = startX + i * spacing;
      ctx.beginPath();
      ctx.moveTo(cx - 2.6, cy + 1.8);
      ctx.lineTo(cx, cy - 1.4);
      ctx.lineTo(cx + 2.6, cy + 1.8);
      ctx.stroke();
    }
  }

  // Word-free visual micro-indicators beneath/beside bar (suppression meter, reload progress, cover shield)
  if (sq.suppression > 8 && !def.isVehicle) {
    const supFrac = Math.min(1, sq.suppression / 100);
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(barX, by + h / 2 + 1.5, barW, 2);
    ctx.fillStyle = supState === 'PINNED' ? '#EF4444' : '#F59E0B';
    ctx.fillRect(barX, by + h / 2 + 1.5, barW * supFrac, 2);
  } else if (sq.reloadTimer > 0) {
    const rldFrac = Math.max(0, Math.min(1, 1 - sq.reloadTimer / def.reloadTime));
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(barX, by + h / 2 + 1.5, barW, 2);
    ctx.fillStyle = '#FBBF24';
    ctx.fillRect(barX, by + h / 2 + 1.5, barW * rldFrac, 2);
  }

  if (sq.coverLevel !== 'NONE' && !def.isVehicle) {
    const sx = bx + w / 2 + 4.5;
    const sy = by;
    ctx.fillStyle = sq.coverLevel === 'HEAVY' ? '#10B981' : '#60A5FA';
    ctx.beginPath();
    ctx.moveTo(sx - 2.5, sy - 2.8);
    ctx.lineTo(sx + 2.5, sy - 2.8);
    ctx.lineTo(sx + 2.5, sy + 0.4);
    ctx.lineTo(sx, sy + 3.2);
    ctx.lineTo(sx - 2.5, sy + 0.4);
    ctx.closePath();
    ctx.fill();
  }

  if (sq.isBroken || (sq.magAmmo === 0 && sq.reserveMags === 0)) {
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(bx - w / 2 - 4, by, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: BattleState,
  camera: CameraState,
  viewW: number,
  viewH: number
) {
  const sx = w / state.width;
  const sy = h / state.height;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#151B19';
  ctx.fillRect(0, 0, w, h);

  // Waterways
  ctx.strokeStyle = '#1D4D58';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (const riv of state.waterways) {
    if (riv.points.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(riv.points[0].x * sx, riv.points[0].y * sy);
    for (let i = 1; i < riv.points.length; i++) {
      ctx.lineTo(riv.points[i].x * sx, riv.points[i].y * sy);
    }
    ctx.stroke();
  }

  // Runways
  for (const rw of state.runways) {
    ctx.save();
    ctx.translate(rw.x * sx, rw.y * sy);
    ctx.rotate(rw.rotation);
    ctx.fillStyle = '#475569';
    ctx.fillRect(-(rw.length * sx) / 2, -(rw.width * sy) / 2, rw.length * sx, Math.max(3, rw.width * sy));
    ctx.restore();
  }

  ctx.strokeStyle = '#333C3A';
  ctx.lineWidth = 3;
  for (const r of state.roads) {
    if (r.points.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(r.points[0].x * sx, r.points[0].y * sy);
    for (let i = 1; i < r.points.length; i++) {
      ctx.lineTo(r.points[i].x * sx, r.points[i].y * sy);
    }
    ctx.stroke();
  }

  // Bridges & Fords
  for (const br of state.bridges) {
    ctx.save();
    ctx.translate(br.x * sx, br.y * sy);
    ctx.rotate(br.rotation);
    ctx.fillStyle = br.kind === 'FORD' ? '#857458' : '#94A3B8';
    ctx.fillRect(-(br.w * sx) / 2, -(br.h * sy) / 2, Math.max(4, br.w * sx), Math.max(3, br.h * sy));
    ctx.restore();
  }

  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    ctx.fillStyle = b.faction === 'FRIENDLY' ? '#3B82F6' : b.faction === 'HOSTILE' ? '#EF4444' : '#4B5553';
    ctx.fillRect(b.x * sx, b.y * sy, Math.max(3, b.w * sx), Math.max(3, b.h * sy));
  }

  for (const sec of state.sectors) {
    ctx.strokeStyle = sec.owner === 'FRIENDLY' ? '#60A5FA' : sec.owner === 'HOSTILE' ? '#F87171' : '#94A3B8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sec.x * sx, sec.y * sy, Math.max(4, sec.radius * sx), 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const sq of state.squads) {
    if (sq.soldiers.length === 0) continue;
    if (sq.faction === 'HOSTILE' && !isPointVisibleToFriendly(state, sq.x, sq.y)) continue;
    ctx.fillStyle = sq.faction === 'FRIENDLY' ? '#60A5FA' : '#F87171';
    ctx.beginPath();
    ctx.arc(sq.x * sx, sq.y * sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const halfW = (viewW / camera.zoom) / 2;
  const halfH = (viewH / camera.zoom) / 2;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.strokeRect((camera.x - halfW) * sx, (camera.y - halfH) * sy, (halfW * 2) * sx, (halfH * 2) * sy);
}

const flagOffscreenCache = new Map<string, HTMLCanvasElement>();

function drawFlagEmblem(
  ctx: CanvasRenderingContext2D,
  emblem: FactionFlagConfig['emblem'],
  cx: number,
  cy: number,
  r: number,
  color: string
) {
  if (emblem === 'NONE') return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (emblem === 'STAR') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.42;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'EAGLE_WINGS') {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.7);
    ctx.lineTo(r * 0.25, -r * 0.2);
    ctx.lineTo(r * 1.15, -r * 0.55);
    ctx.lineTo(r * 0.85, r * 0.2);
    ctx.lineTo(r * 0.25, r * 0.25);
    ctx.lineTo(0, r * 0.85);
    ctx.lineTo(-r * 0.25, r * 0.25);
    ctx.lineTo(-r * 0.85, r * 0.2);
    ctx.lineTo(-r * 1.15, -r * 0.55);
    ctx.lineTo(-r * 0.25, -r * 0.2);
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'SHIELD') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, -r * 0.82);
    ctx.lineTo(r * 0.72, -r * 0.82);
    ctx.lineTo(r * 0.72, r * 0.05);
    ctx.quadraticCurveTo(0, r * 0.95, 0, r * 0.95);
    ctx.quadraticCurveTo(0, r * 0.95, -r * 0.72, r * 0.05);
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'CROSSHAIRS') {
    ctx.lineWidth = Math.max(1.4, r * 0.16);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
    ctx.moveTo(-r, 0);
    ctx.lineTo(-r * 0.32, 0);
    ctx.moveTo(r * 0.32, 0);
    ctx.lineTo(r, 0);
    ctx.moveTo(0, -r);
    ctx.lineTo(0, -r * 0.32);
    ctx.moveTo(0, r * 0.32);
    ctx.lineTo(0, r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
  } else if (emblem === 'SWORDS') {
    ctx.lineWidth = Math.max(1.6, r * 0.18);
    ctx.beginPath();
    ctx.moveTo(-r * 0.78, r * 0.78);
    ctx.lineTo(r * 0.78, -r * 0.78);
    ctx.moveTo(r * 0.78, r * 0.78);
    ctx.lineTo(-r * 0.78, -r * 0.78);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.2, r * 0.14);
    ctx.beginPath();
    ctx.moveTo(-r * 0.78, r * 0.35);
    ctx.lineTo(-r * 0.35, r * 0.78);
    ctx.moveTo(r * 0.78, r * 0.35);
    ctx.lineTo(r * 0.35, r * 0.78);
    ctx.stroke();
  } else if (emblem === 'CHEVRONS') {
    ctx.lineWidth = Math.max(1.8, r * 0.22);
    for (const yOff of [-r * 0.35, r * 0.12, r * 0.58]) {
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, yOff + r * 0.22);
      ctx.lineTo(0, yOff - r * 0.32);
      ctx.lineTo(r * 0.72, yOff + r * 0.22);
      ctx.stroke();
    }
  } else if (emblem === 'LAUREL') {
    ctx.lineWidth = Math.max(1.5, r * 0.16);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, Math.PI * 0.65, Math.PI * 1.45);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, -Math.PI * 0.45, Math.PI * 0.35);
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r * 0.42 : r * 0.18;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'SUNBURST') {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const rad = i % 2 === 0 ? r : r * 0.48;
      const a = (i * Math.PI) / 8;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'CRESCENT') {
    ctx.beginPath();
    ctx.arc(-r * 0.08, 0, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(r * 0.28, 0, r * 0.64, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

function drawFactionFlagFlat(
  ctx: CanvasRenderingContext2D,
  flag: FactionFlagConfig,
  w: number,
  h: number
) {
  ctx.fillStyle = flag.primaryColor;
  ctx.fillRect(0, 0, w, h);

  let emblemX = w * 0.5;
  let emblemY = h * 0.5;
  let emblemR = Math.min(w, h) * 0.28;

  if (flag.layout === 'HORIZONTAL_BICOLOR') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.fillRect(0, h * 0.5, w, h * 0.5);
    ctx.fillStyle = flag.tertiaryColor;
    ctx.fillRect(0, h * 0.46, w, h * 0.08);
  } else if (flag.layout === 'VERTICAL_TRICOLOR') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.fillRect(w / 3, 0, w / 3, h);
    ctx.fillStyle = flag.tertiaryColor;
    ctx.fillRect((w * 2) / 3, 0, w / 3, h);
  } else if (flag.layout === 'HORIZONTAL_TRICOLOR') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.fillRect(0, h / 3, w, h / 3);
    ctx.fillStyle = flag.tertiaryColor;
    ctx.fillRect(0, (h * 2) / 3, w, h / 3);
  } else if (flag.layout === 'NORDIC_CROSS') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.fillRect(w * 0.27, 0, w * 0.18, h);
    ctx.fillRect(0, h * 0.35, w, h * 0.30);
    ctx.fillStyle = flag.tertiaryColor;
    ctx.fillRect(w * 0.31, 0, w * 0.10, h);
    ctx.fillRect(0, h * 0.41, w, h * 0.18);
    emblemX = w * 0.36;
    emblemR = Math.min(w, h) * 0.22;
  } else if (flag.layout === 'CANTON') {
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 === 0 ? flag.primaryColor : flag.secondaryColor;
      ctx.fillRect(0, (i * h) / 5, w, h / 5 + 0.5);
    }
    ctx.fillStyle = flag.tertiaryColor;
    ctx.fillRect(0, 0, w * 0.46, h * 0.56);
    emblemX = w * 0.23;
    emblemY = h * 0.28;
    emblemR = Math.min(w, h) * 0.20;
  } else if (flag.layout === 'DIAGONAL') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.beginPath();
    ctx.moveTo(w, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = flag.tertiaryColor;
    ctx.lineWidth = Math.max(2, h * 0.14);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();
  } else if (flag.layout === 'CHEVRON') {
    ctx.fillStyle = flag.secondaryColor;
    ctx.fillRect(0, h * 0.5, w, h * 0.5);
    ctx.fillStyle = flag.tertiaryColor;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w * 0.46, h * 0.5);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    emblemX = w * 0.18;
    emblemR = Math.min(w, h) * 0.20;
  }

  drawFlagEmblem(ctx, flag.emblem, emblemX, emblemY, emblemR, flag.emblemColor);
}

export function drawFlagpoleWithClothFlag(
  ctx: CanvasRenderingContext2D,
  flag: FactionFlagConfig,
  poleX: number,
  poleY: number,
  poleH: number,
  flagW: number,
  flagH: number,
  simTime: number,
  waveSeed: number
) {
  if (typeof document === 'undefined') return;

  const bufW = 64;
  const bufH = 38;
  const key = JSON.stringify(flag);
  let flagCanvas = flagOffscreenCache.get(key);
  if (!flagCanvas) {
    if (flagOffscreenCache.size > 16) {
      const oldest = flagOffscreenCache.keys().next().value;
      if (oldest !== undefined) flagOffscreenCache.delete(oldest);
    }
    flagCanvas = document.createElement('canvas');
    flagCanvas.width = bufW;
    flagCanvas.height = bufH;
    const fctx = flagCanvas.getContext('2d');
    if (fctx) {
      drawFactionFlagFlat(fctx, flag, bufW, bufH);
    }
    flagOffscreenCache.set(key, flagCanvas);
  }

  ctx.save();
  // Ground cast shadow of pole & fluttering flag
  ctx.strokeStyle = 'rgba(0,0,0,0.34)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(poleX, poleY);
  ctx.lineTo(poleX + poleH * 0.45, poleY + poleH * 0.38);
  ctx.stroke();

  // Steel flagpole mast + gold finial ball
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(poleX, poleY);
  ctx.lineTo(poleX, poleY - poleH);
  ctx.stroke();

  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.arc(poleX, poleY - poleH - 1.2, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // Cloth wave segments rippling in the wind
  const strips = 10;
  const srcStripW = bufW / strips;
  const dstStripW = flagW / strips;
  const topY = poleY - poleH + 2;

  for (let i = 0; i < strips; i++) {
    const frac = (i + 0.5) / strips;
    const wave = Math.sin(simTime * 5.2 + waveSeed - frac * 3.8) * (1.8 * frac);
    const foldShade = Math.cos(simTime * 5.2 + waveSeed - frac * 3.8);
    const dx = poleX + 1.5 + i * dstStripW;
    const dy = topY + wave;

    ctx.drawImage(
      flagCanvas,
      i * srcStripW,
      0,
      srcStripW,
      bufH,
      dx,
      dy,
      dstStripW + 0.5,
      flagH
    );

    if (foldShade > 0.1) {
      ctx.fillStyle = `rgba(255,255,255,${(foldShade * 0.16).toFixed(2)})`;
      ctx.fillRect(dx, dy, dstStripW + 0.5, flagH);
    } else if (foldShade < -0.1) {
      ctx.fillStyle = `rgba(0,0,0,${(-foldShade * 0.24).toFixed(2)})`;
      ctx.fillRect(dx, dy, dstStripW + 0.5, flagH);
    }
  }
  ctx.restore();
}

