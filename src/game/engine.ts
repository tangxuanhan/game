import {
  ABILITY_DEFS,
  BASE_SUPPLY_CAP,
  BUILDING_DEFS,
  COVER_MODIFIERS,
  SUPPLY_PER_SECTOR,
  UNIT_DEFS,
} from './constants';
import { tacticalAudio } from './audio';
import { MAPS, SCENARIOS } from './maps';
import { DEFAULT_FLAG } from './storage';
import {
  AIDifficulty,
  AbilityId,
  BattleState,
  BuildableKind,
  Building,
  CoverLevel,
  Faction,
  FactionFlagConfig,
  MapProp,
  Projectile,
  ScenarioDef,
  SkirmishConfig,
  Soldier,
  SoldierRole,
  Squad,
  SuppressionState,
  UnitType,
  Vec2,
} from './types';

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function segmentIntersectsCircle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return dist(x1, y1, cx, cy) <= r;
  const t = clamp(((cx - x1) * dx + (cy - y1) * dy) / lenSq, 0, 1);
  const px = x1 + t * dx;
  const py = y1 + t * dy;
  return dist(px, py, cx, cy) <= r;
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  const steps = 8;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) {
      return true;
    }
  }
  return false;
}

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return dist(px, py, x1, y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  return dist(px, py, x1 + t * dx, y1 + t * dy);
}

export function pointInOrientedRect(
  px: number,
  py: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  rotation: number
): boolean {
  const dx = px - cx;
  const dy = py - cy;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= w * 0.5 && Math.abs(ly) <= h * 0.5;
}

function pushDecal(state: BattleState, decal: BattleState['decals'][number]) {
  state.decals.push(decal);
  if (state.decals.length > 960) {
    const firstTrackIdx = state.decals.findIndex((d) => d.kind === 'TRACK');
    state.decals.splice(firstTrackIdx >= 0 ? firstTrackIdx : 0, 1);
  }
}

export function isPointInWaterAndBridge(
  state: BattleState,
  x: number,
  y: number
): { inWater: boolean; onBridge: boolean; isFord: boolean } {
  for (const b of state.bridges) {
    if (pointInOrientedRect(x, y, b.x, b.y, b.w + 14, b.h + 14, b.rotation)) {
      if (b.kind === 'FORD') {
        return { inWater: true, onBridge: true, isFord: true };
      }
      return { inWater: false, onBridge: true, isFord: false };
    }
  }
  for (const w of state.waterways) {
    const halfW = w.width * 0.45;
    for (let i = 0; i < w.points.length - 1; i++) {
      const p1 = w.points[i];
      const p2 = w.points[i + 1];
      if (pointToSegmentDist(x, y, p1.x, p1.y, p2.x, p2.y) <= halfW) {
        return { inWater: true, onBridge: false, isFord: false };
      }
    }
  }
  return { inWater: false, onBridge: false, isFord: false };
}

export function isPointOnRunway(
  state: BattleState,
  x: number,
  y: number,
  margin = 0
): boolean {
  for (const rw of state.runways) {
    if (pointInOrientedRect(x, y, rw.x, rw.y, rw.length + margin, rw.width + margin, rw.rotation)) {
      return true;
    }
  }
  return false;
}

export function findBestBridgeCrossing(
  state: BattleState,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): Vec2 | null {
  if (state.waterways.length === 0 || state.bridges.length === 0) return null;
  let crossesDeepWater = false;
  const samples = 12;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const sx = x1 + (x2 - x1) * t;
    const sy = y1 + (y2 - y1) * t;
    const info = isPointInWaterAndBridge(state, sx, sy);
    if (info.inWater && !info.onBridge) {
      crossesDeepWater = true;
      break;
    }
  }
  if (!crossesDeepWater) return null;

  let best: Vec2 | null = null;
  let bestScore = Infinity;
  for (const b of state.bridges) {
    const score = dist(x1, y1, b.x, b.y) + dist(b.x, b.y, x2, y2) + (b.kind === 'FORD' ? 140 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { x: b.x, y: b.y };
    }
  }
  return best;
}

export function getSuppressionState(suppression: number): SuppressionState {
  if (suppression >= 75) return 'PINNED';
  if (suppression >= 35) return 'SUPPRESSED';
  return 'CLEAR';
}

export function getSupplyUsed(state: BattleState, faction: Faction): number {
  const active = state.squads.filter((s) => s.faction === faction && s.soldiers.length > 0).length;
  const queued = state.buildings
    .filter((b) => b.faction === faction)
    .reduce((sum, b) => sum + b.buildQueue.length, 0);
  return active + queued;
}

export function getSupplyCap(state: BattleState, faction: Faction): number {
  const sectorsOwned = state.sectors.filter((s) => s.owner === faction).length;
  let bonus = 0;
  for (const b of state.buildings) {
    if (b.faction === faction && b.hp > 0 && !b.isConstructing && b.kind in BUILDING_DEFS) {
      bonus += BUILDING_DEFS[b.kind as BuildableKind].supplyBonus ?? 0;
    }
  }
  return BASE_SUPPLY_CAP + sectorsOwned * SUPPLY_PER_SECTOR + bonus;
}

function createSoldiers(unitType: UnitType, cx: number, cy: number, nextId: () => string): Soldier[] {
  const def = UNIT_DEFS[unitType];
  const soldiers: Soldier[] = [];
  const count = def.squadSize;
  for (let i = 0; i < count; i++) {
    const angle = count === 1 ? 0 : (i / count) * Math.PI * 2;
    const radius = count === 1 ? 0 : count <= 2 ? 8.5 : 12.5;
    const ox = Math.cos(angle) * radius;
    const oy = Math.sin(angle) * radius;
    let role: SoldierRole = 'SPECIALIST';
    if (def.isVehicle) role = 'VEHICLE';
    else if (unitType === 'RIFLE') {
      role = i === 0 ? 'LEADER' : i === 1 ? 'SAW_GUNNER' : 'RIFLEMAN';
    } else if (i === 0) {
      role = 'LEADER';
    }
    soldiers.push({
      id: nextId(),
      role,
      hp: def.hpPerSoldier,
      maxHp: def.hpPerSoldier,
      x: cx + ox,
      y: cy + oy,
      facing: 0,
      offsetX: ox,
      offsetY: oy,
      targetOffsetX: ox,
      targetOffsetY: oy,
      fireCooldown: Math.random() * def.fireInterval * 0.5,
      muzzleFlashTimer: 0,
      flinchTimer: 0,
      actionTimer: 0,
      stanceBlend: 0,
      coverLevel: 'NONE',
      bleeding: false,
    });
  }
  return soldiers;
}

export function spawnSquad(
  state: BattleState,
  faction: Faction,
  type: UnitType,
  x: number,
  y: number,
  garrisonBuildingId?: string
): Squad {
  const seq = state.nextEntityId++;
  const id = `sq_${seq}`;
  const facing = faction === 'FRIENDLY' ? 0 : Math.PI;
  const def = UNIT_DEFS[type];
  const soldiers = createSoldiers(type, x, y, () => `sol_${state.nextEntityId++}`);
  const countOfType = state.squads.filter((s) => s.faction === faction && s.type === type).length + 1;
  const callsign = `${def.shortLabel}-${countOfType}`;

  const squad: Squad = {
    id,
    callsign,
    faction,
    type,
    x: clamp(x, 30, state.width - 30),
    y: clamp(y, 30, state.height - 30),
    facing,
    turretFacing: facing,
    order: 'IDLE',
    targetPos: null,
    suppressTarget: null,
    waypoints: [],
    targetEnemyId: null,
    targetBuildId: null,
    garrisonBuildingId: null,
    soldiers,
    morale: 100,
    suppression: 0,
    stamina: 100,
    magAmmo: def.magSize,
    maxMagAmmo: def.magSize,
    reserveMags: def.reserveMags,
    maxReserveMags: def.reserveMags,
    resupplying: false,
    reloadTimer: 0,
    coverLevel: 'NONE',
    coverAngle: null,
    flankedTimer: 0,
    setupProgress: def.setupTime ? def.setupTime : 0,
    isSetup: !def.setupTime,
    isBroken: false,
    isHealing: false,
    stance: 'STANDARD',
    posture: 'MOBILE',
    abilityCooldowns: {},
    lastHitTime: -99,
    recoilTimer: 0,
    trackPhase: 0,
    currentSpeed: 0,
    pitchTilt: 0,
    kills: 0,
    veterancy: 0,
  };

  for (const sol of soldiers) {
    sol.facing = facing;
  }

  if (garrisonBuildingId) {
    const b = state.buildings.find((bld) => bld.id === garrisonBuildingId);
    if (b && b.garrisonedSquadIds.length < b.garrisonCapacity && UNIT_DEFS[type].canGarrison) {
      b.garrisonedSquadIds.push(squad.id);
      b.faction = faction;
      squad.garrisonBuildingId = b.id;
      squad.x = b.x + b.w / 2;
      squad.y = b.y + b.h / 2;
      squad.coverLevel = 'HEAVY';
    }
  }

  state.squads.push(squad);
  return squad;
}

function generateMapProps(mapId: string): MapProp[] {
  if (mapId === 'URBAN_CROSSROADS') {
    return [
      { id: 'pr_1', x: 1280, y: 1530, w: 30, h: 16, rotation: 0.05, kind: 'CAR', color: '#64748B' },
      { id: 'pr_2', x: 1640, y: 1670, w: 30, h: 16, rotation: -0.08, kind: 'CAR', color: '#9CA3AF' },
      { id: 'pr_3', x: 3120, y: 1530, w: 30, h: 16, rotation: 0.12, kind: 'CAR', color: '#78716C' },
      { id: 'pr_4', x: 3740, y: 1670, w: 30, h: 16, rotation: 3.1, kind: 'CAR', color: '#475569' },
      { id: 'pr_5', x: 1460, y: 920, w: 28, h: 15, rotation: Math.PI / 2, kind: 'CAR', color: '#CBD5E1' },
      { id: 'pr_6', x: 3940, y: 2280, w: 28, h: 15, rotation: -Math.PI / 2, kind: 'CAR', color: '#94A3B8' },
      { id: 'pr_7', x: 840, y: 1980, w: 30, h: 16, rotation: Math.PI / 2, kind: 'CAR', color: '#4B5563' },
      { id: 'pr_8', x: 4560, y: 1120, w: 30, h: 16, rotation: -Math.PI / 2, kind: 'CAR', color: '#64748B' },
      { id: 'pr_9', x: 2240, y: 560, w: 38, h: 17, rotation: 0.04, kind: 'TRUCK', color: '#6B7280' },
      { id: 'pr_10', x: 3160, y: 2640, w: 38, h: 17, rotation: 3.12, kind: 'TRUCK', color: '#475569' },
      { id: 'pr_11', x: 1770, y: 400, w: 44, h: 18, rotation: 0.02, kind: 'CONTAINER', color: '#7C2D12' },
      { id: 'pr_12', x: 3630, y: 2790, w: 44, h: 18, rotation: -0.04, kind: 'CONTAINER', color: '#1E3A8A' },
      { id: 'pr_13', x: 2080, y: 1180, w: 30, h: 16, rotation: Math.PI / 2, kind: 'CAR', color: '#9CA3AF' },
      { id: 'pr_14', x: 3320, y: 2040, w: 30, h: 16, rotation: -Math.PI / 2, kind: 'CAR', color: '#475569' },
    ];
  }
  if (mapId === 'RED_RIDGE') {
    return [
      { id: 'pr_r1', x: 960, y: 1460, w: 46, h: 32, rotation: 0.4, kind: 'ROCK' },
      { id: 'pr_r2', x: 1760, y: 1080, w: 52, h: 36, rotation: -0.3, kind: 'ROCK' },
      { id: 'pr_r3', x: 3420, y: 2080, w: 50, h: 34, rotation: 0.7, kind: 'ROCK' },
      { id: 'pr_r4', x: 4220, y: 1720, w: 44, h: 30, rotation: -0.5, kind: 'ROCK' },
      { id: 'pr_r5', x: 1680, y: 2520, w: 42, h: 28, rotation: 0.2, kind: 'ROCK' },
      { id: 'pr_r6', x: 3720, y: 680, w: 46, h: 30, rotation: -0.8, kind: 'ROCK' },
      { id: 'pr_r7', x: 2560, y: 980, w: 40, h: 26, rotation: 1.1, kind: 'ROCK' },
      { id: 'pr_r8', x: 2840, y: 2240, w: 42, h: 28, rotation: -0.9, kind: 'ROCK' },
      { id: 'pr_r9', x: 1380, y: 2300, w: 40, h: 18, rotation: -0.35, kind: 'TRUCK', color: '#78716C' },
      { id: 'pr_r10', x: 3960, y: 880, w: 40, h: 18, rotation: 2.8, kind: 'TRUCK', color: '#57534E' },
      { id: 'pr_r11', x: 2240, y: 1620, w: 44, h: 30, rotation: 0.15, kind: 'ROCK' },
      { id: 'pr_r12', x: 3260, y: 1240, w: 46, h: 32, rotation: -0.6, kind: 'ROCK' },
    ];
  }
  if (mapId === 'EUPHRATES_CROSSING') {
    return [
      { id: 'pr_e1', x: 1420, y: 1580, w: 32, h: 16, rotation: 0.08, kind: 'CAR', color: '#9CA3AF' },
      { id: 'pr_e2', x: 1840, y: 1725, w: 40, h: 18, rotation: -0.05, kind: 'TRUCK', color: '#78716C' },
      { id: 'pr_e3', x: 2200, y: 1480, w: 44, h: 18, rotation: 0.12, kind: 'CONTAINER', color: '#7C2D12' },
      { id: 'pr_e4', x: 3420, y: 1580, w: 32, h: 16, rotation: 3.05, kind: 'CAR', color: '#CBD5E1' },
      { id: 'pr_e5', x: 3940, y: 1730, w: 40, h: 18, rotation: 0.04, kind: 'TRUCK', color: '#64748B' },
      { id: 'pr_e6', x: 3560, y: 1080, w: 44, h: 18, rotation: 1.5, kind: 'CONTAINER', color: '#3F6212' },
      { id: 'pr_e7', x: 1820, y: 660, w: 44, h: 30, rotation: 0.35, kind: 'ROCK' },
      { id: 'pr_e8', x: 3780, y: 2660, w: 46, h: 32, rotation: -0.45, kind: 'ROCK' },
      { id: 'pr_e9', x: 2820, y: 1180, w: 38, h: 26, rotation: 0.6, kind: 'ROCK' },
      { id: 'pr_e10', x: 1120, y: 2180, w: 30, h: 16, rotation: Math.PI / 2, kind: 'CAR', color: '#64748B' },
      { id: 'pr_e11', x: 4320, y: 1180, w: 30, h: 16, rotation: -Math.PI / 2, kind: 'CAR', color: '#94A3B8' },
    ];
  }
  if (mapId === 'KANDAHAR_AIRFIELD') {
    return [
      { id: 'pr_k1', x: 1100, y: 1380, w: 56, h: 28, rotation: 0, kind: 'FUEL_TANK', color: '#CBD5E1' },
      { id: 'pr_k2', x: 1100, y: 1435, w: 56, h: 28, rotation: 0, kind: 'FUEL_TANK', color: '#CBD5E1' },
      { id: 'pr_k3', x: 1100, y: 1490, w: 56, h: 28, rotation: 0, kind: 'FUEL_TANK', color: '#E2E8F0' },
      { id: 'pr_k4', x: 4480, y: 1820, w: 56, h: 28, rotation: 0, kind: 'FUEL_TANK', color: '#E2E8F0' },
      { id: 'pr_k5', x: 4480, y: 1875, w: 56, h: 28, rotation: 0, kind: 'FUEL_TANK', color: '#CBD5E1' },
      { id: 'pr_k6', x: 1760, y: 2480, w: 42, h: 18, rotation: 0.03, kind: 'TRUCK', color: '#847A5E' },
      { id: 'pr_k7', x: 3840, y: 1120, w: 42, h: 18, rotation: 3.1, kind: 'TRUCK', color: '#6B6652' },
      { id: 'pr_k8', x: 4340, y: 1520, w: 44, h: 18, rotation: Math.PI / 2, kind: 'CONTAINER', color: '#9A3412' },
      { id: 'pr_k9', x: 4340, y: 1580, w: 44, h: 18, rotation: Math.PI / 2, kind: 'CONTAINER', color: '#1E3A8A' },
      { id: 'pr_k10', x: 2040, y: 520, w: 48, h: 32, rotation: 0.3, kind: 'ROCK' },
      { id: 'pr_k11', x: 3560, y: 500, w: 46, h: 30, rotation: -0.5, kind: 'ROCK' },
      { id: 'pr_k12', x: 2800, y: 2820, w: 48, h: 32, rotation: 0.25, kind: 'ROCK' },
    ];
  }
  return [
    { id: 'pr_c1', x: 1460, y: 1460, w: 44, h: 18, rotation: 0, kind: 'CONTAINER', color: '#7C2D12' },
    { id: 'pr_c2', x: 1460, y: 1740, w: 44, h: 18, rotation: 0.05, kind: 'CONTAINER', color: '#1E3A8A' },
    { id: 'pr_c3', x: 4040, y: 1460, w: 44, h: 18, rotation: 0, kind: 'CONTAINER', color: '#365314' },
    { id: 'pr_c4', x: 4040, y: 1740, w: 44, h: 18, rotation: -0.04, kind: 'CONTAINER', color: '#9A3412' },
    { id: 'pr_c5', x: 1360, y: 580, w: 42, h: 18, rotation: Math.PI / 2, kind: 'CONTAINER', color: '#1E293B' },
    { id: 'pr_c6', x: 4100, y: 2620, w: 42, h: 18, rotation: Math.PI / 2, kind: 'CONTAINER', color: '#3F6212' },
    { id: 'pr_c7', x: 2120, y: 1440, w: 40, h: 18, rotation: 0.08, kind: 'TRUCK', color: '#4D5D3F' },
    { id: 'pr_c8', x: 2940, y: 1740, w: 40, h: 18, rotation: -0.06, kind: 'TRUCK', color: '#3F4B35' },
    { id: 'pr_c9', x: 1120, y: 2420, w: 46, h: 30, rotation: 0.4, kind: 'ROCK' },
    { id: 'pr_c10', x: 4380, y: 780, w: 46, h: 30, rotation: -0.4, kind: 'ROCK' },
  ];
}

export function createInitialBattleState(options: {
  mode: 'SCENARIO' | 'SKIRMISH';
  scenarioId?: string;
  skirmishConfig?: SkirmishConfig;
  playerFlag?: FactionFlagConfig;
}): BattleState {
  let scenario: ScenarioDef | undefined;
  let mapId = 'URBAN_CROSSROADS';
  let difficulty: AIDifficulty = 'VETERAN';
  let startManpower = 480;
  let startMunitions = 150;
  let winCondition: BattleState['winCondition'] = 'HOLD_AND_DESTROY_FOB';

  let isRanked = false;
  let revealMap = false;

  if (options.mode === 'SCENARIO' && options.scenarioId) {
    scenario = SCENARIOS.find((s) => s.id === options.scenarioId) ?? SCENARIOS[0];
    mapId = scenario.mapId;
    difficulty = scenario.difficulty;
    startManpower = scenario.startingManpower;
    startMunitions = scenario.startingMunitions;
    winCondition = scenario.winCondition;
  } else if (options.skirmishConfig) {
    mapId = options.skirmishConfig.mapId;
    difficulty = options.skirmishConfig.difficulty;
    isRanked = Boolean(options.skirmishConfig.isRanked);
    revealMap = Boolean(options.skirmishConfig.revealMap);
    if (options.skirmishConfig.winCondition) {
      winCondition = options.skirmishConfig.winCondition;
    }
    if (typeof options.skirmishConfig.startingManpower === 'number') {
      startManpower = options.skirmishConfig.startingManpower;
    } else if (options.skirmishConfig.startingResources === 'HIGH') {
      startManpower = 850;
    } else {
      startManpower = 480;
    }
    if (typeof options.skirmishConfig.startingMunitions === 'number') {
      startMunitions = options.skirmishConfig.startingMunitions;
    } else if (options.skirmishConfig.startingResources === 'HIGH') {
      startMunitions = 320;
    } else {
      startMunitions = 150;
    }
  }

  const map = MAPS[mapId] ?? MAPS.URBAN_CROSSROADS;
  const fogCellSize = 40;
  const fogCols = Math.ceil(map.width / fogCellSize);
  const fogRows = Math.ceil(map.height / fogCellSize);

  const state: BattleState = {
    mode: options.mode,
    scenarioId: scenario?.id ?? null,
    isRanked,
    revealMap,
    mapId: map.id,
    theme: map.theme,
    width: map.width,
    height: map.height,
    difficulty,
    winCondition,
    timeLimitSeconds: scenario?.timeLimitSeconds,
    playerFlag: options.playerFlag ? { ...options.playerFlag } : { ...DEFAULT_FLAG },
    friendlyManpower: startManpower,
    friendlyMunitions: startMunitions,
    hostileManpower: difficulty === 'COMMANDER' ? startManpower + 220 : difficulty === 'VETERAN' ? startManpower + 60 : startManpower - 80,
    hostileMunitions: difficulty === 'COMMANDER' ? startMunitions + 120 : startMunitions,
    supplyCap: BASE_SUPPLY_CAP,
    roads: map.roads.map((r) => ({ width: r.width, points: r.points.map((p) => ({ ...p })) })),
    waterways: (map.waterways ?? []).map((w) => ({ width: w.width, points: w.points.map((p) => ({ ...p })) })),
    bridges: (map.bridges ?? []).map((b) => ({ ...b })),
    runways: (map.runways ?? []).map((rw) => ({ ...rw })),
    foliageZones: map.foliageZones.map((f) => ({ ...f })),
    elevationRidges: map.elevationRidges.map((e) => ({ ...e })),
    buildings: map.buildings.map((b) => ({
      ...b,
      garrisonedSquadIds: [],
      buildQueue: [],
      rallyPoint: b.rallyPoint ? { ...b.rallyPoint } : null,
    })),
    coverNodes: map.coverNodes.map((c) => ({ ...c })),
    sectors: map.sectors.map((s) => ({ ...s })),
    squads: [],
    projectiles: [],
    smokeClouds: [],
    explosions: [],
    callouts: [],
    reconPings: [],
    casualties: [],
    decals: [],
    impacts: [],
    acoustics: [],
    props: generateMapProps(map.id),
    fogCols,
    fogRows,
    fogCellSize,
    fogVisible: new Uint8Array(fogCols * fogRows),
    selectedSquadIds: [],
    selectedBuildingId: null,
    activeAbilityTarget: null,
    activeBuildTarget: null,
    attackMoveMode: false,
    suppressMode: false,
    aiDecisionTimer: 1.5,
    aiWaveTimer: 6,
    outcome: 'ONGOING',
    outcomeReason: '',
    stats: {
      elapsedSeconds: 0,
      friendlyCasualties: 0,
      hostileCasualties: 0,
      flanksExecuted: 0,
      sectorsCaptured: 0,
      squadsLost: 0,
      enemyVehiclesDestroyed: 0,
    },
    nextEntityId: 1,
  };

  if (scenario) {
    for (const u of scenario.playerStartUnits) {
      const sq = spawnSquad(
        state,
        'FRIENDLY',
        u.type,
        map.friendlySpawn.x + u.offsetX,
        map.friendlySpawn.y + u.offsetY
      );
      if (state.selectedSquadIds.length === 0) {
        state.selectedSquadIds.push(sq.id);
      }
    }
    for (const u of scenario.hostileStartUnits) {
      spawnSquad(state, 'HOSTILE', u.type, u.x, u.y, u.garrisonBuildingId);
    }
  } else {
    // Skirmish standard opening forces
    const s1 = spawnSquad(state, 'FRIENDLY', 'RIFLE', map.friendlySpawn.x + 110, map.friendlySpawn.y - 45);
    spawnSquad(state, 'FRIENDLY', 'RIFLE', map.friendlySpawn.x + 110, map.friendlySpawn.y + 45);
    spawnSquad(state, 'FRIENDLY', 'HMG', map.friendlySpawn.x + 65, map.friendlySpawn.y);
    spawnSquad(state, 'FRIENDLY', 'BUILDER', map.friendlySpawn.x + 25, map.friendlySpawn.y + 75);
    state.selectedSquadIds.push(s1.id);

    spawnSquad(state, 'HOSTILE', 'RIFLE', map.hostileSpawn.x - 110, map.hostileSpawn.y - 45);
    spawnSquad(state, 'HOSTILE', 'RIFLE', map.hostileSpawn.x - 110, map.hostileSpawn.y + 45);
    spawnSquad(state, 'HOSTILE', 'HMG', map.hostileSpawn.x - 65, map.hostileSpawn.y);
    spawnSquad(state, 'HOSTILE', 'BUILDER', map.hostileSpawn.x - 25, map.hostileSpawn.y - 75);
  }

  updateFogOfWar(state);
  return state;
}

export function hasLineOfSight(
  state: BattleState,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ignoreBuildingIds: (string | null)[] = []
): boolean {
  for (const smoke of state.smokeClouds) {
    if (segmentIntersectsCircle(x1, y1, x2, y2, smoke.x, smoke.y, smoke.radius * 0.85)) {
      return false;
    }
  }
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    if (ignoreBuildingIds.includes(b.id)) continue;
    if (segmentIntersectsRect(x1, y1, x2, y2, b.x, b.y, b.w, b.h)) {
      return false;
    }
  }
  return true;
}

function updateFogOfWar(state: BattleState) {
  const { fogCols, fogRows, fogCellSize, fogVisible } = state;
  if (state.revealMap) {
    fogVisible.fill(2);
    return;
  }
  for (let i = 0; i < fogVisible.length; i++) {
    if (fogVisible[i] === 2) fogVisible[i] = 1;
  }

  const revealCircle = (cx: number, cy: number, range: number) => {
    const minCol = Math.max(0, Math.floor((cx - range) / fogCellSize));
    const maxCol = Math.min(fogCols - 1, Math.floor((cx + range) / fogCellSize));
    const minRow = Math.max(0, Math.floor((cy - range) / fogCellSize));
    const maxRow = Math.min(fogRows - 1, Math.floor((cy + range) / fogCellSize));
    const rSq = range * range;

    for (let r = minRow; r <= maxRow; r++) {
      const wy = (r + 0.5) * fogCellSize;
      for (let c = minCol; c <= maxCol; c++) {
        const wx = (c + 0.5) * fogCellSize;
        const dx = wx - cx;
        const dy = wy - cy;
        if (dx * dx + dy * dy <= rSq) {
          fogVisible[r * fogCols + c] = 2;
        }
      }
    }
  };

  for (const sq of state.squads) {
    if (sq.faction !== 'FRIENDLY' || sq.soldiers.length === 0) continue;
    const def = UNIT_DEFS[sq.type];
    const bonus = sq.garrisonBuildingId ? 55 : 0;
    revealCircle(sq.x, sq.y, def.sightRange + bonus);
  }

  for (const b of state.buildings) {
    if (b.faction === 'FRIENDLY' && b.hp > 0) {
      const sight = b.isCommandBase
        ? 310
        : b.kind in BUILDING_DEFS && !b.isConstructing
        ? BUILDING_DEFS[b.kind as BuildableKind].sightRange
        : 220;
      revealCircle(b.x + b.w / 2, b.y + b.h / 2, sight);
    }
  }

  for (const s of state.sectors) {
    if (s.owner === 'FRIENDLY') {
      revealCircle(s.x, s.y, s.radius + 70);
    }
  }

  for (const ping of state.reconPings) {
    if (ping.kind === 'UAV') {
      revealCircle(ping.x, ping.y, ping.radius);
    }
  }
}

export function isPointVisibleToFriendly(state: BattleState, x: number, y: number): boolean {
  const c = clamp(Math.floor(x / state.fogCellSize), 0, state.fogCols - 1);
  const r = clamp(Math.floor(y / state.fogCellSize), 0, state.fogRows - 1);
  return state.fogVisible[r * state.fogCols + c] === 2;
}

function addCallout(
  state: BattleState,
  x: number,
  y: number,
  text: string,
  tone: 'AMBER' | 'RED' | 'BLUE' | 'GREEN'
) {
  // Prevent spam on same area
  const duplicate = state.callouts.find(
    (c) => c.text === text && dist(c.x, c.y, x, y) < 48 && c.age < 0.7
  );
  if (duplicate) return;
  state.callouts.push({
    id: `cal_${state.nextEntityId++}`,
    x,
    y: y - 22,
    text,
    tone,
    age: 0,
    maxAge: 1.4,
  });
}

export function ejectSquadFromBuilding(state: BattleState, squad: Squad) {
  if (!squad.garrisonBuildingId) return;
  const b = state.buildings.find((bld) => bld.id === squad.garrisonBuildingId);
  if (b) {
    b.garrisonedSquadIds = b.garrisonedSquadIds.filter((id) => id !== squad.id);
    if (b.garrisonedSquadIds.length === 0 && !b.isCommandBase) {
      b.faction = 'NEUTRAL';
    }
    squad.x = b.x + b.w / 2;
    squad.y = b.y + b.h + 28;
  }
  squad.garrisonBuildingId = null;
  for (const sol of squad.soldiers) {
    sol.x = squad.x + sol.offsetX;
    sol.y = squad.y + sol.offsetY;
  }
}

export function canPlaceBuilding(
  state: BattleState,
  kind: BuildableKind,
  centerX: number,
  centerY: number
): boolean {
  const bDef = BUILDING_DEFS[kind];
  const bx = centerX - bDef.w / 2;
  const by = centerY - bDef.h / 2;
  if (bx < 40 || by < 40 || bx + bDef.w > state.width - 40 || by + bDef.h > state.height - 40) {
    return false;
  }
  const pad = 18;
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    if (bx < b.x + b.w + pad && bx + bDef.w + pad > b.x && by < b.y + b.h + pad && by + bDef.h + pad > b.y) {
      return false;
    }
  }
  for (const sec of state.sectors) {
    if (dist(centerX, centerY, sec.x, sec.y) < 42) {
      return false;
    }
  }
  const checkPts: [number, number][] = [
    [centerX, centerY],
    [bx, by],
    [bx + bDef.w, by],
    [bx, by + bDef.h],
    [bx + bDef.w, by + bDef.h],
  ];
  for (const [px, py] of checkPts) {
    const wInfo = isPointInWaterAndBridge(state, px, py);
    if (wInfo.inWater || wInfo.onBridge) return false;
    if (isPointOnRunway(state, px, py, 12)) return false;
  }
  return true;
}

export function issueBuildOrder(
  state: BattleState,
  squadId: string,
  kind: BuildableKind,
  worldPos: Vec2
): boolean {
  const sq = state.squads.find((s) => s.id === squadId && s.soldiers.length > 0 && !s.isBroken);
  if (!sq || !UNIT_DEFS[sq.type].canBuild) return false;
  if (!canPlaceBuilding(state, kind, worldPos.x, worldPos.y)) return false;

  const bDef = BUILDING_DEFS[kind];
  if (sq.faction === 'FRIENDLY') {
    if (state.friendlyManpower < bDef.manpowerCost || state.friendlyMunitions < bDef.munitionsCost) {
      return false;
    }
    state.friendlyManpower -= bDef.manpowerCost;
    state.friendlyMunitions -= bDef.munitionsCost;
  } else {
    if (state.hostileManpower < bDef.manpowerCost || state.hostileMunitions < bDef.munitionsCost) {
      return false;
    }
    state.hostileManpower -= bDef.manpowerCost;
    state.hostileMunitions -= bDef.munitionsCost;
  }

  if (sq.garrisonBuildingId) {
    ejectSquadFromBuilding(state, sq);
  }

  const bx = worldPos.x - bDef.w / 2;
  const by = worldPos.y - bDef.h / 2;
  const newB: Building = {
    id: `bld_${state.nextEntityId++}`,
    x: bx,
    y: by,
    w: bDef.w,
    h: bDef.h,
    hp: Math.round(bDef.maxHp * 0.2),
    maxHp: bDef.maxHp,
    kind,
    faction: sq.faction,
    garrisonCapacity: bDef.garrisonCapacity,
    garrisonedSquadIds: [],
    buildQueue: [],
    rallyPoint: {
      x: clamp(worldPos.x + (sq.faction === 'FRIENDLY' ? 85 : -85), 40, state.width - 40),
      y: clamp(worldPos.y, 40, state.height - 40),
    },
    isConstructing: true,
    buildProgress: 0,
    buildTime: bDef.buildTime,
    turretFacing: sq.faction === 'FRIENDLY' ? 0 : Math.PI,
    fireCooldown: 0,
    muzzleFlashTimer: 0,
  };
  state.buildings.push(newB);

  const standAngle = Math.atan2(sq.y - worldPos.y, sq.x - worldPos.x);
  const standDist = Math.max(bDef.w, bDef.h) * 0.5 + 16;
  sq.order = 'CONSTRUCT';
  sq.targetBuildId = newB.id;
  sq.targetPos = {
    x: clamp(worldPos.x + Math.cos(standAngle) * standDist, 30, state.width - 30),
    y: clamp(worldPos.y + Math.sin(standAngle) * standDist, 30, state.height - 30),
  };
  sq.waypoints = [];
  sq.targetEnemyId = null;
  sq.suppressTarget = null;
  return true;
}

export function issueRepairBuildingOrder(state: BattleState, squadIds: string[], buildingId: string): boolean {
  const b = state.buildings.find((bld) => bld.id === buildingId && bld.hp > 0);
  if (!b) return false;
  let assigned = false;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  for (const id of squadIds) {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq || sq.isBroken || (!UNIT_DEFS[sq.type].canBuild && sq.type !== 'ENGINEER')) continue;
    if (sq.garrisonBuildingId) ejectSquadFromBuilding(state, sq);
    const standAngle = Math.atan2(sq.y - by, sq.x - bx);
    const standDist = Math.max(b.w, b.h) * 0.5 + 16;
    sq.order = 'CONSTRUCT';
    sq.targetBuildId = b.id;
    sq.targetPos = {
      x: clamp(bx + Math.cos(standAngle) * standDist, 30, state.width - 30),
      y: clamp(by + Math.sin(standAngle) * standDist, 30, state.height - 30),
    };
    sq.waypoints = [];
    sq.targetEnemyId = null;
    sq.suppressTarget = null;
    assigned = true;
  }
  return assigned;
}

export function queueUnitProduction(
  state: BattleState,
  buildingId: string,
  unitType: UnitType,
  faction: Faction
): boolean {
  const b = state.buildings.find((bld) => bld.id === buildingId && bld.faction === faction && bld.hp > 0);
  if (!b || b.isConstructing) return false;
  const isMotorPool = b.kind === 'MOTOR_POOL';
  if (!b.isCommandBase && !isMotorPool) return false;
  const def = UNIT_DEFS[unitType];
  if (isMotorPool && def.category !== 'VEHICLE') return false;
  if (b.buildQueue.length >= 5) return false;

  const cap = getSupplyCap(state, faction);
  if (getSupplyUsed(state, faction) >= cap) return false;

  if (faction === 'FRIENDLY') {
    if (state.friendlyManpower < def.manpowerCost || state.friendlyMunitions < def.munitionsCost) {
      return false;
    }
    state.friendlyManpower -= def.manpowerCost;
    state.friendlyMunitions -= def.munitionsCost;
  } else {
    if (state.hostileManpower < def.manpowerCost || state.hostileMunitions < def.munitionsCost) {
      return false;
    }
    state.hostileManpower -= def.manpowerCost;
    state.hostileMunitions -= def.munitionsCost;
  }

  const time = isMotorPool ? def.buildTime * 0.8 : def.buildTime;
  b.buildQueue.push({
    id: `prod_${state.nextEntityId++}`,
    unitType,
    remainingTime: time,
    totalTime: time,
  });
  return true;
}

export function issueMoveOrder(
  state: BattleState,
  squadIds: string[],
  target: Vec2,
  attackMove: boolean,
  queueWaypoint = false
) {
  const count = squadIds.length;
  squadIds.forEach((id, idx) => {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq || sq.isBroken) return;

    if (sq.garrisonBuildingId) {
      ejectSquadFromBuilding(state, sq);
    }

    // Spread multiple squads cleanly around click target
    const spreadAngle = count <= 1 ? 0 : (idx / count) * Math.PI * 2;
    const spreadDist = count <= 1 ? 0 : 34;
    let destX = clamp(target.x + Math.cos(spreadAngle) * spreadDist, 30, state.width - 30);
    let destY = clamp(target.y + Math.sin(spreadAngle) * spreadDist, 30, state.height - 30);

    // Smart cover snap when single squad or close to cover node
    if (count === 1 && !attackMove) {
      let bestCover = null;
      let bestDist = 54;
      for (const node of state.coverNodes) {
        const d = dist(destX, destY, node.x, node.y);
        if (d < bestDist) {
          bestDist = d;
          bestCover = node;
        }
      }
      if (bestCover) {
        destX = bestCover.x - Math.cos(bestCover.angle) * 10;
        destY = bestCover.y - Math.sin(bestCover.angle) * 10;
      }
    }

    if (queueWaypoint && sq.targetPos) {
      sq.waypoints.push({ x: destX, y: destY });
    } else {
      const def = UNIT_DEFS[sq.type];
      const bridgePt =
        !def.isAircraft && !def.isAmphibious
          ? findBestBridgeCrossing(state, sq.x, sq.y, destX, destY)
          : null;
      if (bridgePt && dist(sq.x, sq.y, bridgePt.x, bridgePt.y) > 55 && dist(bridgePt.x, bridgePt.y, destX, destY) > 55) {
        sq.targetPos = bridgePt;
        sq.waypoints = [{ x: destX, y: destY }];
      } else {
        sq.waypoints = [];
        sq.targetPos = { x: destX, y: destY };
      }
      sq.order = attackMove ? 'ATTACK_MOVE' : 'MOVE';
      sq.targetEnemyId = null;
      sq.targetBuildId = null;
      sq.suppressTarget = null;
    }
  });
}

export function issueRetreatOrder(state: BattleState, squadIds: string[]) {
  const fob = state.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
  const retreatX = fob ? fob.x + fob.w / 2 + 65 : 220;
  const retreatY = fob ? fob.y + fob.h / 2 : state.height / 2;

  for (const id of squadIds) {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq) continue;
    if (sq.garrisonBuildingId) ejectSquadFromBuilding(state, sq);
    const def = UNIT_DEFS[sq.type];
    const destX = clamp(retreatX + (Math.random() - 0.5) * 70, 40, state.width - 40);
    const destY = clamp(retreatY + (Math.random() - 0.5) * 70, 40, state.height - 40);
    const bridgePt =
      !def.isAircraft && !def.isAmphibious
        ? findBestBridgeCrossing(state, sq.x, sq.y, destX, destY)
        : null;
    if (bridgePt && dist(sq.x, sq.y, bridgePt.x, bridgePt.y) > 55 && dist(bridgePt.x, bridgePt.y, destX, destY) > 55) {
      sq.targetPos = bridgePt;
      sq.waypoints = [{ x: destX, y: destY }];
    } else {
      sq.targetPos = { x: destX, y: destY };
      sq.waypoints = [];
    }
    sq.order = 'RETREAT';
    sq.targetEnemyId = null;
    sq.targetBuildId = null;
    sq.suppressTarget = null;
  }
}

export function issueGarrisonOrder(state: BattleState, squadIds: string[], buildingId: string) {
  const b = state.buildings.find((bld) => bld.id === buildingId && bld.hp > 0 && !bld.isConstructing);
  if (!b) return;
  for (const id of squadIds) {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq || sq.isBroken || !UNIT_DEFS[sq.type].canGarrison) continue;
    if (sq.garrisonBuildingId === buildingId) continue;
    if (sq.garrisonBuildingId) ejectSquadFromBuilding(state, sq);
    sq.order = 'GARRISON';
    sq.targetPos = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    sq.waypoints = [];
    sq.suppressTarget = null;
    sq.targetBuildId = null;
    sq.targetEnemyId = buildingId; // temporarily store buildingId
  }
}

export function issueAttackTargetOrder(state: BattleState, squadIds: string[], enemySquadId: string) {
  for (const id of squadIds) {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq || sq.isBroken) continue;
    sq.targetEnemyId = enemySquadId;
    sq.targetBuildId = null;
    sq.suppressTarget = null;
    sq.order = 'ATTACK_MOVE';
  }
}

export function issueSuppressOrder(state: BattleState, squadIds: string[], target: Vec2) {
  for (const id of squadIds) {
    const sq = state.squads.find((s) => s.id === id && s.faction === 'FRIENDLY');
    if (!sq || sq.isBroken) continue;
    sq.suppressTarget = { x: target.x, y: target.y };
    sq.targetEnemyId = null;
    sq.targetBuildId = null;
    sq.targetPos = null;
    sq.waypoints = [];
    sq.order = 'SUPPRESS_ZONE';
    sq.stance = 'STANDARD';
  }
}

export function triggerSquadAbility(
  state: BattleState,
  squadId: string,
  abilityId: AbilityId,
  target?: Vec2
): boolean {
  const sq = state.squads.find((s) => s.id === squadId);
  if (!sq || sq.soldiers.length === 0 || sq.isBroken) return false;
  const def = ABILITY_DEFS[abilityId];
  const cd = sq.abilityCooldowns[abilityId] ?? 0;
  if (cd > 0) return false;

  if (sq.faction === 'FRIENDLY') {
    if (state.friendlyMunitions < def.munitionsCost) return false;
  } else {
    if (state.hostileMunitions < def.munitionsCost) return false;
  }

  const tx = target?.x ?? sq.x;
  const ty = target?.y ?? sq.y;
  if (def.requiresTarget && dist(sq.x, sq.y, tx, ty) > def.range + 20) {
    return false;
  }

  if (sq.faction === 'FRIENDLY') {
    state.friendlyMunitions -= def.munitionsCost;
  } else {
    state.hostileMunitions -= def.munitionsCost;
  }
  sq.abilityCooldowns[abilityId] = def.cooldown;

  if (abilityId === 'SMOKE') {
    if (sq.soldiers[0]) sq.soldiers[0].actionTimer = 0.45;
    sq.facing = Math.atan2(ty - sq.y, tx - sq.x);
    state.smokeClouds.push({
      id: `smk_${state.nextEntityId++}`,
      x: tx,
      y: ty,
      radius: def.radius,
      remainingTime: 13,
      maxTime: 13,
    });
    state.explosions.push({
      id: `exp_${state.nextEntityId++}`,
      x: tx,
      y: ty,
      radius: 36,
      age: 0,
      maxAge: 0.45,
      kind: 'SMOKE_POP',
    });
    if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, tx, ty)) {
      tacticalAudio.playSmoke();
      addCallout(state, tx, ty, 'SMOKE OUT', 'BLUE');
    }
  } else if (abilityId === 'FRAG') {
    if (sq.soldiers[0]) sq.soldiers[0].actionTimer = 0.45;
    const angle = Math.atan2(ty - sq.y, tx - sq.x);
    sq.facing = angle;
    const totalDist = dist(sq.x, sq.y, tx, ty);
    state.projectiles.push({
      id: `prj_${state.nextEntityId++}`,
      faction: sq.faction,
      kind: 'FRAG',
      startX: sq.x,
      startY: sq.y,
      x: sq.x,
      y: sq.y,
      targetX: tx,
      targetY: ty,
      vx: Math.cos(angle) * 260,
      vy: Math.sin(angle) * 260,
      speed: 260,
      progress: 0,
      totalDist,
      damage: 78,
      suppression: 42,
      armorPen: 0.5,
      splashRadius: def.radius,
    });
  } else if (abilityId === 'BARRAGE') {
    const isMlrs = sq.type === 'MLRS';
    const isSpg = sq.type === 'SPG';
    const count = isMlrs ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const jitterX = tx + (Math.random() - 0.5) * (isMlrs || isSpg ? 115 : 75);
      const jitterY = ty + (Math.random() - 0.5) * (isMlrs || isSpg ? 115 : 75);
      const angle = Math.atan2(jitterY - sq.y, jitterX - sq.x);
      const totalDist = dist(sq.x, sq.y, jitterX, jitterY);
      const speed = (isMlrs ? 340 : isSpg ? 265 : 230) - i * 16;
      state.projectiles.push({
        id: `prj_${state.nextEntityId++}`,
        faction: sq.faction,
        kind: isMlrs ? 'MLRS_ROCKET' : isSpg ? 'HOWITZER_155' : 'MORTAR_HE',
        startX: sq.x,
        startY: sq.y,
        x: sq.x,
        y: sq.y,
        targetX: jitterX,
        targetY: jitterY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        speed,
        progress: 0,
        totalDist,
        damage: isSpg ? 98 : isMlrs ? 82 : 70,
        suppression: isSpg ? 58 : isMlrs ? 52 : 48,
        armorPen: isSpg ? 0.86 : isMlrs ? 0.78 : 0.6,
        splashRadius: isSpg ? 86 : isMlrs ? 78 : 68,
      });
    }
    if (isMlrs) {
      tacticalAudio.playRocket();
    } else if (isSpg) {
      tacticalAudio.playHowitzer();
    }
    if (sq.faction === 'FRIENDLY') {
      addCallout(state, tx, ty, 'SPLASH INCOMING', 'AMBER');
    }
  } else if (abilityId === 'UAV_RECON') {
    state.reconPings.push({
      id: `uav_${state.nextEntityId++}`,
      x: tx,
      y: ty,
      radius: def.radius,
      remainingTime: 12,
      maxTime: 12,
      kind: 'UAV',
    });
    if (sq.faction === 'FRIENDLY') {
      tacticalAudio.playOrderConfirm();
      addCallout(state, tx, ty, 'UAV RECON', 'BLUE');
    }
  } else if (abilityId === 'RALLY') {
    for (const ally of state.squads) {
      if (ally.faction !== sq.faction || ally.soldiers.length === 0) continue;
      if (dist(sq.x, sq.y, ally.x, ally.y) <= def.radius) {
        ally.suppression = 0;
        ally.morale = Math.min(100, ally.morale + 45);
        ally.isBroken = false;
        if (ally.order === 'RETREAT') ally.order = 'IDLE';
      }
    }
    if (sq.faction === 'FRIENDLY') {
      tacticalAudio.playSectorCaptured(true);
      addCallout(state, sq.x, sq.y, 'RALLIED', 'GREEN');
    }
  }

  return true;
}

function updateCoverForSquad(state: BattleState, sq: Squad) {
  if (sq.garrisonBuildingId) {
    sq.coverLevel = 'HEAVY';
    sq.coverAngle = null;
    return;
  }
  if (UNIT_DEFS[sq.type].isVehicle) {
    sq.coverLevel = 'NONE';
    sq.coverAngle = null;
    return;
  }

  let bestCover: CoverLevel = 'NONE';
  let bestAngle: number | null = null;

  for (const node of state.coverNodes) {
    if (dist(sq.x, sq.y, node.x, node.y) <= node.radius + 16) {
      if (node.level === 'HEAVY' || bestCover === 'NONE') {
        bestCover = node.level;
        bestAngle = node.angle;
      }
    }
  }

  if (bestCover === 'NONE') {
    for (const prop of state.props) {
      if (dist(sq.x, sq.y, prop.x, prop.y) <= Math.max(prop.w, prop.h) * 0.65 + 15) {
        bestCover = prop.kind === 'CONTAINER' ? 'HEAVY' : 'LIGHT';
        bestAngle = null;
        break;
      }
    }
  }

  if (bestCover === 'NONE') {
    for (const fol of state.foliageZones) {
      if (dist(sq.x, sq.y, fol.x, fol.y) <= fol.radius) {
        bestCover = 'LIGHT';
        bestAngle = null;
        break;
      }
    }
  }

  sq.coverLevel = bestCover;
  sq.coverAngle = bestAngle;
}

function applyDamageToSquad(
  state: BattleState,
  target: Squad,
  shooterX: number,
  shooterY: number,
  rawDamage: number,
  rawSuppression: number,
  armorPen: number,
  isSplash: boolean,
  attackerSquadId?: string
) {
  if (target.soldiers.length === 0) return;

  const targetDef = UNIT_DEFS[target.type];
  const incomingAngle = Math.atan2(shooterY - target.y, shooterX - target.x);
  const protectDir = target.coverAngle ?? target.facing;
  const angleDiff = Math.abs(normalizeAngle(incomingAngle - protectDir));

  // Flanking check: side/rear fire (> 72 deg from protected arc) bypasses directional cover
  const isFlanked =
    !isSplash &&
    !target.garrisonBuildingId &&
    angleDiff > 1.26;

  let coverMod = COVER_MODIFIERS[target.coverLevel];
  if (isFlanked && target.coverAngle !== null) {
    // Directional cover bypassed!
    coverMod = COVER_MODIFIERS.NONE;
  }

  const proneMult = !targetDef.isVehicle && target.posture === 'PRONE' ? 0.72 : 1.0;

  let damage = rawDamage * (isSplash && target.garrisonBuildingId ? 1.45 : coverMod.damageMult) * proneMult;
  if (targetDef.isVehicle) {
    const deflectionThreshold =
      target.type === 'TANK'
        ? 0.52
        : target.type === 'IFV'
        ? 0.36
        : target.type === 'STRYKER' || target.type === 'AMPHIB_APC'
        ? 0.34
        : target.type === 'AA_TANK'
        ? 0.34
        : target.type === 'SPG'
        ? 0.28
        : target.type === 'HELI'
        ? 0.22
        : target.type === 'REAPER'
        ? 0.20
        : target.type === 'MLRS'
        ? 0.18
        : 0.2;
    if (armorPen <= deflectionThreshold) {
      damage *=
        target.type === 'TANK'
          ? 0.04
          : target.type === 'IFV' || target.type === 'AA_TANK' || target.type === 'STRYKER' || target.type === 'AMPHIB_APC'
          ? 0.06
          : 0.12;
      // Armor deflection sparks flying away along incoming vector
      for (let i = 0; i < 5; i++) {
        const a = incomingAngle + (Math.random() - 0.5) * 1.9;
        const spd = 65 + Math.random() * 55;
        state.impacts.push({
          id: `imp_${state.nextEntityId++}`,
          x: target.x + Math.cos(incomingAngle) * 10 + (Math.random() - 0.5) * 8,
          y: target.y + Math.sin(incomingAngle) * 10 + (Math.random() - 0.5) * 8,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          maxAge: 0.22 + Math.random() * 0.1,
          size: 1.0 + Math.random() * 0.5,
          kind: 'SPARK',
        });
      }
      if (target.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, target.x, target.y)) {
        tacticalAudio.playRicochet();
      }
    } else {
      damage *= armorPen;
      if (isPointVisibleToFriendly(state, target.x, target.y)) {
        for (let i = 0; i < 3; i++) {
          const a = incomingAngle + Math.PI + (Math.random() - 0.5) * 1.4;
          const spd = 45 + Math.random() * 45;
          state.impacts.push({
            id: `imp_${state.nextEntityId++}`,
            x: target.x + Math.cos(incomingAngle) * 8,
            y: target.y + Math.sin(incomingAngle) * 8,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            age: 0,
            maxAge: 0.26,
            size: 1.2,
            kind: 'SPARK',
          });
        }
      }
    }
  }
  if (isFlanked) {
    damage *= 1.55;
    target.flankedTimer = 2.0;
    target.morale = Math.max(0, target.morale - 4.5);
    if (target.faction === 'HOSTILE') {
      state.stats.flanksExecuted += 1;
    }
    if (target.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, target.x, target.y)) {
      addCallout(state, target.x, target.y, 'FLANKED!', 'RED');
    }
  }

  // Apply suppression (vehicles cannot be pinned; retreat & veterancy resist suppression)
  if (!targetDef.isVehicle) {
    const prevState = getSuppressionState(target.suppression);
    const vetSupMult = Math.max(0.68, 1 - target.veterancy * 0.1);
    const retreatSupMult = target.order === 'RETREAT' ? 0.55 : 1.0;
    const supGain = rawSuppression * (isFlanked ? 1.45 : coverMod.suppressionMult) * proneMult * vetSupMult * retreatSupMult;
    target.suppression = clamp(target.suppression + supGain, 0, 100);
    const nextState = getSuppressionState(target.suppression);
    if (prevState !== 'PINNED' && nextState === 'PINNED') {
      if (target.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, target.x, target.y)) {
        addCallout(state, target.x, target.y, 'PINNED!', 'AMBER');
      }
    }
  }

  target.lastHitTime = state.stats.elapsedSeconds;

  // Trigger flinch on nearby squadmates when taking fire
  if (!targetDef.isVehicle) {
    for (const s of target.soldiers) {
      if (Math.random() < 0.7) s.flinchTimer = Math.max(s.flinchTimer, 0.35);
    }
  }

  // Apply HP damage to a random alive soldier in the squad
  const solIdx = Math.floor(Math.random() * target.soldiers.length);
  const soldier = target.soldiers[solIdx];
  soldier.hp -= damage;
  soldier.flinchTimer = 0.45;

  if (!targetDef.isVehicle && damage >= 4 && isPointVisibleToFriendly(state, soldier.x, soldier.y)) {
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      state.impacts.push({
        id: `imp_${state.nextEntityId++}`,
        x: soldier.x,
        y: soldier.y,
        vx: Math.cos(a) * 18,
        vy: Math.sin(a) * 18,
        age: 0,
        maxAge: 0.35,
        kind: 'BLOOD',
      });
    }
  }

  if (!targetDef.isVehicle && soldier.hp > 0 && soldier.hp < soldier.maxHp * 0.45) {
    soldier.bleeding = true;
  }

  if (soldier.hp <= 0) {
    state.casualties.push({
      id: `cas_${state.nextEntityId++}`,
      x: soldier.x,
      y: soldier.y,
      rotation: Math.random() * Math.PI * 2,
      faction: target.faction,
      isVehicle: targetDef.isVehicle,
    });
    if (state.casualties.length > 180) state.casualties.shift();

    target.soldiers.splice(solIdx, 1);
    target.morale = Math.max(0, target.morale - (targetDef.isVehicle ? 0 : 18));
    if (target.faction === 'FRIENDLY') {
      state.stats.friendlyCasualties += 1;
      if (target.soldiers.length === 0) state.stats.squadsLost += 1;
    } else {
      state.stats.hostileCasualties += 1;
      if (target.soldiers.length === 0 && targetDef.isVehicle) {
        state.stats.enemyVehiclesDestroyed += 1;
      }
    }

    // Credit attacker squad kills & veterancy promotion
    if (attackerSquadId) {
      const attacker = state.squads.find((s) => s.id === attackerSquadId && s.soldiers.length > 0);
      if (attacker) {
        attacker.kills += targetDef.isVehicle ? 3 : 1;
        const nextVet = attacker.kills >= 12 ? 3 : attacker.kills >= 6 ? 2 : attacker.kills >= 3 ? 1 : 0;
        if (nextVet > attacker.veterancy) {
          attacker.veterancy = nextVet;
          if (attacker.faction === 'FRIENDLY') {
            tacticalAudio.playPromote();
            addCallout(state, attacker.x, attacker.y, `VETERAN RANK ${nextVet}`, 'GREEN');
          }
        }
      }
    }

    if (target.soldiers.length === 0) {
      if (target.garrisonBuildingId) {
        ejectSquadFromBuilding(state, target);
      }
      state.selectedSquadIds = state.selectedSquadIds.filter((id) => id !== target.id);
      if (targetDef.isVehicle) {
        state.explosions.push({
          id: `exp_${state.nextEntityId++}`,
          x: target.x,
          y: target.y,
          radius: 48,
          age: 0,
          maxAge: 0.7,
          kind: 'VEHICLE',
        });
        pushDecal(state, {
          id: `dec_${state.nextEntityId++}`,
          x: target.x,
          y: target.y,
          radius: 26,
          kind: 'SCORCH',
        });
        tacticalAudio.playExplosion();
      }
    }
  }

  // Check morale break
  if (target.soldiers.length > 0 && !targetDef.isVehicle && target.morale <= 20 && !target.isBroken) {
    target.isBroken = true;
    if (target.garrisonBuildingId) {
      ejectSquadFromBuilding(state, target);
    }
    target.order = 'RETREAT';
    const fob = state.buildings.find((b) => b.faction === target.faction && b.isCommandBase);
    target.targetPos = fob
      ? { x: fob.x + fob.w / 2, y: fob.y + fob.h / 2 }
      : { x: target.faction === 'FRIENDLY' ? 200 : state.width - 200, y: state.height / 2 };
    target.waypoints = [];
    if (target.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, target.x, target.y)) {
      addCallout(state, target.x, target.y, 'MORALE BROKEN', 'RED');
    }
  }
}

function updateEnemyAI(state: BattleState, dt: number) {
  state.aiDecisionTimer -= dt;
  state.aiWaveTimer -= dt;

  const hostileFob = state.buildings.find((b) => b.faction === 'HOSTILE' && b.isCommandBase && b.hp > 0);
  const hostileMotorPool = state.buildings.find(
    (b) => b.faction === 'HOSTILE' && b.kind === 'MOTOR_POOL' && b.hp > 0 && !b.isConstructing
  );
  if (hostileFob && state.aiWaveTimer <= 0) {
    state.aiWaveTimer = state.difficulty === 'COMMANDER' ? 5.2 : state.difficulty === 'VETERAN' ? 7.2 : 10.2;
    const hostileSquads = state.squads.filter((s) => s.faction === 'HOSTILE' && s.soldiers.length > 0);
    const hasPlayerArmor = state.squads.some(
      (s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0 && UNIT_DEFS[s.type].isVehicle
    );
    const hasPlayerHeli = state.squads.some(
      (s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0 && UNIT_DEFS[s.type].isAircraft
    );

    let desired: UnitType = 'RIFLE';
    const rifleCount = hostileSquads.filter(
      (s) => s.type === 'RIFLE' || s.type === 'GRENADIER' || s.type === 'SPEC_OPS' || s.type === 'BREACHER'
    ).length;
    const hmgCount = hostileSquads.filter((s) => s.type === 'HMG').length;
    const atCount = hostileSquads.filter((s) => s.type === 'ANTI_ARMOR' || s.type === 'ATGM_TEAM').length;
    const aaCount = hostileSquads.filter((s) => s.type === 'AA_TANK').length;
    const builderCount = hostileSquads.filter((s) => s.type === 'BUILDER').length;
    const artyCount = hostileSquads.filter((s) => s.type === 'MORTAR' || s.type === 'MLRS' || s.type === 'SPG').length;

    if (builderCount === 0 && state.difficulty !== 'RECRUIT') {
      desired = 'BUILDER';
    } else if (hasPlayerHeli && aaCount < 1 && state.hostileManpower >= 320 && state.hostileMunitions >= 110) {
      desired = 'AA_TANK';
    } else if (hasPlayerArmor && atCount < 2) {
      desired = state.hostileMunitions >= 90 && Math.random() < 0.5 ? 'ATGM_TEAM' : 'ANTI_ARMOR';
    } else if (rifleCount < 2) {
      const r = Math.random();
      desired = r < 0.42 ? 'RIFLE' : r < 0.65 ? 'BREACHER' : r < 0.85 ? 'GRENADIER' : 'SPEC_OPS';
    } else if (hmgCount < 1) {
      desired = 'HMG';
    } else if (artyCount < 1 && state.hostileMunitions >= 80 && state.difficulty !== 'RECRUIT') {
      if (state.hostileManpower >= 430 && state.hostileMunitions >= 175) {
        desired = Math.random() < 0.5 ? 'SPG' : 'MLRS';
      } else {
        desired = 'MORTAR';
      }
    } else if (state.hostileManpower >= 460 && state.hostileMunitions >= 180 && state.difficulty === 'COMMANDER') {
      const r = Math.random();
      desired = r < 0.22 ? 'TANK' : r < 0.40 ? 'REAPER' : r < 0.56 ? 'HELI' : r < 0.74 ? 'STRYKER' : r < 0.88 ? 'AMPHIB_APC' : 'SPG';
    } else if (state.hostileManpower >= 340 && state.hostileMunitions >= 110 && state.difficulty !== 'RECRUIT') {
      const r = Math.random();
      desired =
        state.waterways.length > 0 && r < 0.25
          ? 'AMPHIB_APC'
          : r < 0.26
          ? 'STRYKER'
          : r < 0.52
          ? 'IFV'
          : r < 0.74
          ? 'TANK'
          : r < 0.88
          ? 'AA_TANK'
          : 'REAPER';
    } else if (state.hostileManpower >= 260 && state.hostileMunitions >= 60 && state.difficulty !== 'RECRUIT') {
      const r = Math.random();
      desired = r < 0.35 ? 'BREACHER' : r < 0.6 ? 'SPEC_OPS' : r < 0.8 ? 'LIGHT_VEHICLE' : 'ATGM_TEAM';
    } else {
      const pool: UnitType[] = ['RIFLE', 'BREACHER', 'GRENADIER', 'HMG', 'MARKSMAN', 'ENGINEER', 'MEDIC'];
      desired = pool[Math.floor(Math.random() * pool.length)];
    }

    const prodBuilding =
      UNIT_DEFS[desired].category === 'VEHICLE' && hostileMotorPool && hostileMotorPool.buildQueue.length < 3
        ? hostileMotorPool
        : hostileFob;
    queueUnitProduction(state, prodBuilding.id, desired, 'HOSTILE');
  }

  if (state.aiDecisionTimer > 0) return;
  state.aiDecisionTimer = state.difficulty === 'COMMANDER' ? 2.2 : 3.2;

  const hostileSquads = state.squads.filter(
    (s) => s.faction === 'HOSTILE' && s.soldiers.length > 0 && !s.isBroken
  );
  const targetSectors = state.sectors.filter((s) => s.owner !== 'HOSTILE');
  const friendlySquads = state.squads.filter((s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0);
  const hostileBuildings = state.buildings.filter((b) => b.faction === 'HOSTILE' && b.hp > 0);

  const assignAiMove = (sq: Squad, dest: Vec2, order: Squad['order'] = 'ATTACK_MOVE') => {
    const def = UNIT_DEFS[sq.type];
    const bridgePt = !def.isAircraft && !def.isAmphibious ? findBestBridgeCrossing(state, sq.x, sq.y, dest.x, dest.y) : null;
    if (bridgePt && dist(sq.x, sq.y, bridgePt.x, bridgePt.y) > 55 && dist(bridgePt.x, bridgePt.y, dest.x, dest.y) > 55) {
      sq.targetPos = bridgePt;
      sq.waypoints = [dest];
    } else {
      sq.targetPos = dest;
      sq.waypoints = [];
    }
    sq.order = order;
  };

  for (const sq of hostileSquads) {
    if (sq.garrisonBuildingId || sq.order === 'CONSTRUCT') continue;

    // Hostile Pioneer Builder places tactical bunkers, aid stations, logistics hubs, C-RAMs, howitzer pits, radar, or motor pools
    if (sq.type === 'BUILDER' && sq.order === 'IDLE') {
      const unfinished = hostileBuildings.find((b) => b.isConstructing || b.hp < b.maxHp * 0.7);
      if (unfinished) {
        const bx = unfinished.x + unfinished.w / 2;
        const by = unfinished.y + unfinished.h / 2;
        sq.order = 'CONSTRUCT';
        sq.targetBuildId = unfinished.id;
        sq.targetPos = { x: bx + 42, y: by };
        continue;
      }
      const bunkerCount = hostileBuildings.filter((b) => b.kind === 'BUNKER').length;
      const cramCount = hostileBuildings.filter((b) => b.kind === 'AA_EMPLACEMENT').length;
      const mpCount = hostileBuildings.filter((b) => b.kind === 'MOTOR_POOL').length;
      const radarCount = hostileBuildings.filter((b) => b.kind === 'RADAR_TOWER').length;
      const hospCount = hostileBuildings.filter((b) => b.kind === 'FIELD_HOSPITAL').length;
      const depotCount = hostileBuildings.filter((b) => b.kind === 'SUPPLY_DEPOT').length;
      const howCount = hostileBuildings.filter((b) => b.kind === 'HOWITZER_PIT').length;

      let buildKind: BuildableKind | null = null;
      if (bunkerCount < 2 && state.hostileManpower >= 170 && state.hostileMunitions >= 40) buildKind = 'BUNKER';
      else if (depotCount < 1 && state.hostileManpower >= 200 && state.hostileMunitions >= 40) buildKind = 'SUPPLY_DEPOT';
      else if (cramCount < 1 && state.hostileManpower >= 230 && state.hostileMunitions >= 70) buildKind = 'AA_EMPLACEMENT';
      else if (mpCount < 1 && state.hostileManpower >= 250 && state.hostileMunitions >= 60) buildKind = 'MOTOR_POOL';
      else if (hospCount < 1 && state.hostileManpower >= 180 && state.hostileMunitions >= 40) buildKind = 'FIELD_HOSPITAL';
      else if (howCount < 1 && state.hostileManpower >= 290 && state.hostileMunitions >= 110 && state.difficulty !== 'RECRUIT') buildKind = 'HOWITZER_PIT';
      else if (radarCount < 1 && state.hostileManpower >= 190 && state.hostileMunitions >= 45) buildKind = 'RADAR_TOWER';

      if (buildKind && hostileFob) {
        const isBaseSupport = buildKind === 'MOTOR_POOL' || buildKind === 'RADAR_TOWER' || buildKind === 'SUPPLY_DEPOT' || buildKind === 'FIELD_HOSPITAL';
        const anchorX = isBaseSupport
          ? clamp(hostileFob.x - 165 + (Math.random() - 0.5) * 140, 120, state.width - 120)
          : clamp(hostileFob.x - 420 + (Math.random() - 0.5) * 260, 220, state.width - 220);
        const anchorY = clamp(hostileFob.y + (Math.random() - 0.5) * 380, 160, state.height - 160);
        if (issueBuildOrder(state, sq.id, buildKind, { x: anchorX, y: anchorY })) {
          continue;
        }
      }
    }

    const supState = getSuppressionState(sq.suppression);
    if (supState !== 'CLEAR' && sq.coverLevel === 'NONE' && sq.order === 'IDLE' && !UNIT_DEFS[sq.type].isVehicle) {
      const nearCover = state.coverNodes.find((c) => dist(sq.x, sq.y, c.x, c.y) < 190);
      if (nearCover) {
        assignAiMove(sq, { x: nearCover.x, y: nearCover.y }, 'MOVE');
        continue;
      }
    }

    if (
      supState === 'PINNED' &&
      (sq.type === 'RIFLE' || sq.type === 'GRENADIER' || sq.type === 'SPEC_OPS' || sq.type === 'BREACHER') &&
      (sq.abilityCooldowns.SMOKE ?? 0) <= 0 &&
      state.hostileMunitions >= 20
    ) {
      triggerSquadAbility(state, sq.id, 'SMOKE', { x: sq.x, y: sq.y });
    }

    if (sq.order === 'IDLE') {
      if ((sq.type === 'MORTAR' || sq.type === 'MLRS' || sq.type === 'SPG') && friendlySquads.length > 0) {
        const target = friendlySquads[Math.floor(Math.random() * friendlySquads.length)];
        const d = dist(sq.x, sq.y, target.x, target.y);
        const desiredStandoff = sq.type === 'SPG' ? 510 : sq.type === 'MLRS' ? 480 : 340;
        if (d > desiredStandoff + 110) {
          const angle = Math.atan2(target.y - sq.y, target.x - sq.x);
          assignAiMove(sq, {
            x: clamp(target.x - Math.cos(angle) * desiredStandoff, 80, state.width - 80),
            y: clamp(target.y - Math.sin(angle) * desiredStandoff, 80, state.height - 80),
          });
        }
        continue;
      }

      if ((sq.type === 'HELI' || sq.type === 'REAPER') && friendlySquads.length > 0) {
        const target = friendlySquads[Math.floor(Math.random() * friendlySquads.length)];
        assignAiMove(sq, {
          x: clamp(target.x + (Math.random() - 0.5) * 160, 80, state.width - 80),
          y: clamp(target.y + (Math.random() - 0.5) * 160, 80, state.height - 80),
        });
        continue;
      }

      if (targetSectors.length > 0) {
        const sorted = [...targetSectors].sort(
          (a, b) => dist(sq.x, sq.y, a.x, a.y) - dist(sq.x, sq.y, b.x, b.y)
        );
        const pick = sorted[Math.random() < 0.7 || sorted.length === 1 ? 0 : 1];
        const jitterX = (Math.random() - 0.5) * 95;
        const jitterY = (Math.random() - 0.5) * 95;
        assignAiMove(sq, {
          x: clamp(pick.x + jitterX, 60, state.width - 60),
          y: clamp(pick.y + jitterY, 60, state.height - 60),
        });
      } else if (friendlySquads.length > 0) {
        const target = friendlySquads[0];
        assignAiMove(sq, { x: target.x, y: target.y });
      }
    }
  }
}

export function stepSimulation(state: BattleState, rawDt: number) {
  if (state.outcome !== 'ONGOING') return;
  const dt = Math.min(rawDt, 0.05);
  state.stats.elapsedSeconds += dt;

  // 1. Resource Income & Supply Cap
  let friendlyMpRate = 8;
  let friendlyMunRate = 4;
  let hostileMpRate = state.difficulty === 'COMMANDER' ? 11 : state.difficulty === 'VETERAN' ? 8.5 : 6.5;
  let hostileMunRate = state.difficulty === 'COMMANDER' ? 5.5 : 4;

  for (const sec of state.sectors) {
    if (sec.owner === 'FRIENDLY') {
      friendlyMpRate += sec.manpowerRate;
      friendlyMunRate += sec.munitionsRate;
    } else if (sec.owner === 'HOSTILE') {
      hostileMpRate += sec.manpowerRate * (state.difficulty === 'COMMANDER' ? 1.15 : 1);
      hostileMunRate += sec.munitionsRate;
    }
  }

  for (const b of state.buildings) {
    if (b.hp <= 0 || b.isConstructing || b.faction === 'NEUTRAL') continue;
    if (b.kind in BUILDING_DEFS) {
      const bDef = BUILDING_DEFS[b.kind as BuildableKind];
      if (b.faction === 'FRIENDLY') {
        friendlyMpRate += bDef.manpowerBonus ?? 0;
        friendlyMunRate += bDef.munitionsBonus ?? 0;
      } else {
        hostileMpRate += bDef.manpowerBonus ?? 0;
        hostileMunRate += bDef.munitionsBonus ?? 0;
      }
    }
  }

  state.friendlyManpower += friendlyMpRate * dt;
  state.friendlyMunitions += friendlyMunRate * dt;
  state.hostileManpower += hostileMpRate * dt;
  state.hostileMunitions += hostileMunRate * dt;
  state.supplyCap = getSupplyCap(state, 'FRIENDLY');

  // 2. Building Production Queues, Motor Pool Repairs & Automated Defense Turrets
  for (const b of state.buildings) {
    if (b.hp <= 0 || b.faction === 'NEUTRAL') continue;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;

    if (!b.isConstructing && b.buildQueue.length > 0) {
      const item = b.buildQueue[0];
      item.remainingTime -= dt;
      if (item.remainingTime <= 0) {
        b.buildQueue.shift();
        const spawnX = bx + (b.faction === 'FRIENDLY' ? 55 : -55);
        const spawnY = by + (Math.random() - 0.5) * 40;
        const sq = spawnSquad(state, b.faction, item.unitType, spawnX, spawnY);
        if (b.rallyPoint) {
          sq.targetPos = {
            x: b.rallyPoint.x + (Math.random() - 0.5) * 40,
            y: b.rallyPoint.y + (Math.random() - 0.5) * 40,
          };
          sq.order = 'ATTACK_MOVE';
        }
        if (b.faction === 'FRIENDLY') {
          addCallout(state, sq.x, sq.y, `${UNIT_DEFS[item.unitType].shortLabel.toUpperCase()} READY`, 'GREEN');
        }
      }
    }

    // Motor Pool passive vehicle repair aura
    if (!b.isConstructing && b.kind === 'MOTOR_POOL') {
      for (const ally of state.squads) {
        if (ally.faction !== b.faction || ally.soldiers.length === 0 || !UNIT_DEFS[ally.type].isVehicle) continue;
        if (dist(bx, by, ally.x, ally.y) <= 155 && ally.soldiers[0].hp < ally.soldiers[0].maxHp) {
          ally.soldiers[0].hp = Math.min(ally.soldiers[0].maxHp, ally.soldiers[0].hp + 14 * dt);
        }
      }
    }

    // Role-2 Field Aid Station passive infantry healing, morale & bleed cure
    if (!b.isConstructing && b.kind === 'FIELD_HOSPITAL') {
      const healR = BUILDING_DEFS.FIELD_HOSPITAL.healRadius ?? 185;
      for (const ally of state.squads) {
        if (ally.faction !== b.faction || ally.soldiers.length === 0 || UNIT_DEFS[ally.type].isVehicle) continue;
        if (dist(bx, by, ally.x, ally.y) <= healR) {
          ally.suppression = Math.max(0, ally.suppression - 14 * dt);
          ally.morale = Math.min(100, ally.morale + 8 * dt);
          for (const sol of ally.soldiers) {
            sol.bleeding = false;
            if (sol.hp < sol.maxHp) {
              sol.hp = Math.min(sol.maxHp, sol.hp + 7.0 * dt);
            }
          }
        }
      }
    }

    // Radar dish gentle sweep rotation when idle
    if (!b.isConstructing && b.kind === 'RADAR_TOWER') {
      b.turretFacing = normalizeAngle((b.turretFacing ?? 0) + 1.45 * dt);
    }

    // Automated Bunkers (.50 cal RWS), C-RAM Defense Turrets (20mm rotary), & M777 155mm Howitzer Pits
    if (!b.isConstructing && (b.kind === 'BUNKER' || b.kind === 'AA_EMPLACEMENT' || b.kind === 'HOWITZER_PIT')) {
      const bDef = BUILDING_DEFS[b.kind];
      const range = bDef.attackRange ?? 260;
      const minRange = bDef.minRange ?? 0;
      const isHowitzer = b.kind === 'HOWITZER_PIT';
      if ((b.muzzleFlashTimer ?? 0) > 0) b.muzzleFlashTimer = Math.max(0, (b.muzzleFlashTimer ?? 0) - dt);
      if ((b.fireCooldown ?? 0) > 0) b.fireCooldown = Math.max(0, (b.fireCooldown ?? 0) - dt);

      let targetSq: Squad | null = null;
      let bestScore = Infinity;
      for (const other of state.squads) {
        if (other.faction === b.faction || other.soldiers.length === 0) continue;
        const d = dist(bx, by, other.x, other.y);
        if (d > range || d < minRange) continue;
        const otherDef = UNIT_DEFS[other.type];
        if (isHowitzer && otherDef.isAircraft) continue;
        if (!isHowitzer && !otherDef.isAircraft && !hasLineOfSight(state, bx, by, other.x, other.y, [b.id, other.garrisonBuildingId])) {
          continue;
        }
        // C-RAM strongly prioritizes aircraft
        const score = b.kind === 'AA_EMPLACEMENT' && otherDef.isAircraft ? d * 0.35 : d;
        if (score < bestScore) {
          bestScore = score;
          targetSq = other;
        }
      }

      if (targetSq) {
        const desired = Math.atan2(targetSq.y - by, targetSq.x - bx);
        const cur = b.turretFacing ?? desired;
        const diff = normalizeAngle(desired - cur);
        const rotSpeed = isHowitzer ? 2.4 : 7.5;
        b.turretFacing = normalizeAngle(cur + clamp(diff, -rotSpeed * dt, rotSpeed * dt));

        if ((b.fireCooldown ?? 0) <= 0 && Math.abs(diff) < 0.35) {
          b.fireCooldown = (bDef.fireInterval ?? 0.3) * (0.9 + Math.random() * 0.2);
          b.muzzleFlashTimer = isHowitzer ? 0.16 : 0.08;
          const scatter = isHowitzer ? 38 : b.kind === 'AA_EMPLACEMENT' ? 12 : 16;
          const aimX = targetSq.x + (Math.random() - 0.5) * scatter;
          const aimY = targetSq.y + (Math.random() - 0.5) * scatter;
          const ang = Math.atan2(aimY - by, aimX - bx);
          const speed = isHowitzer ? 250 : b.kind === 'AA_EMPLACEMENT' ? 760 : 650;
          const isTargetAir = UNIT_DEFS[targetSq.type].isAircraft;
          const dmg = (bDef.damagePerShot ?? 10) * (b.kind === 'AA_EMPLACEMENT' && isTargetAir ? 1.55 : 1);

          state.projectiles.push({
            id: `prj_${state.nextEntityId++}`,
            faction: b.faction,
            kind: isHowitzer ? 'HOWITZER_155' : b.kind === 'AA_EMPLACEMENT' ? 'CRAM_20MM' : 'TRACER_MG',
            startX: bx,
            startY: by,
            x: bx + Math.cos(ang) * (isHowitzer ? 28 : 18),
            y: by + Math.sin(ang) * (isHowitzer ? 28 : 18),
            targetX: aimX,
            targetY: aimY,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed,
            speed,
            progress: 0,
            totalDist: Math.max(12, dist(bx, by, aimX, aimY)),
            damage: dmg,
            suppression: bDef.suppressionPerShot ?? 10,
            armorPen: bDef.armorPen ?? 0.45,
            splashRadius: isHowitzer ? 74 : b.kind === 'AA_EMPLACEMENT' ? 10 : 0,
            targetSquadId: targetSq.id,
          });

          if (b.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, bx, by)) {
            if (isHowitzer) {
              tacticalAudio.playHowitzer();
              for (let si = 0; si < 4; si++) {
                const sidePort = si >= 2 ? (si === 2 ? -1.3 : 1.3) : 0;
                const sAng = ang + sidePort + (Math.random() - 0.5) * 0.35;
                const sSpd = si >= 2 ? 32 + Math.random() * 14 : 20 + si * 9;
                state.impacts.push({
                  id: `imp_${state.nextEntityId++}`,
                  x: bx + Math.cos(ang) * 32,
                  y: by + Math.sin(ang) * 32,
                  vx: Math.cos(sAng) * sSpd + (Math.random() - 0.5) * 10,
                  vy: Math.sin(sAng) * sSpd - 10 + (Math.random() - 0.5) * 10,
                  age: 0,
                  maxAge: 0.95 + si * 0.12,
                  size: 1.25 + si * 0.18,
                  rot: Math.random() * Math.PI * 2,
                  kind: 'SMOKE_WISP',
                });
              }
            } else if (b.kind === 'AA_EMPLACEMENT') {
              tacticalAudio.playCram();
              const ejectAng = ang + Math.PI / 2 + (Math.random() - 0.5) * 0.4;
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: bx + Math.cos(ang) * 6,
                y: by + Math.sin(ang) * 6,
                vx: Math.cos(ejectAng) * (24 + Math.random() * 14),
                vy: Math.sin(ejectAng) * (24 + Math.random() * 14),
                age: 0,
                maxAge: 0.32,
                size: 1.25,
                rot: Math.random() * Math.PI * 2,
                kind: 'CASING',
              });
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: bx + Math.cos(ang) * 28,
                y: by + Math.sin(ang) * 28,
                vx: Math.cos(ang) * 18 + (Math.random() - 0.5) * 10,
                vy: Math.sin(ang) * 18 - 8 + (Math.random() - 0.5) * 10,
                age: 0,
                maxAge: 0.56,
                size: 0.85,
                kind: 'SMOKE_WISP',
              });
            } else {
              tacticalAudio.playHmg();
              const ejectAng = ang + Math.PI / 2 + (Math.random() - 0.5) * 0.4;
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: bx + Math.cos(ang) * 4,
                y: by + Math.sin(ang) * 4,
                vx: Math.cos(ejectAng) * (20 + Math.random() * 12),
                vy: Math.sin(ejectAng) * (20 + Math.random() * 12),
                age: 0,
                maxAge: 0.32,
                size: 1.05,
                rot: Math.random() * Math.PI * 2,
                kind: 'CASING',
              });
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: bx + Math.cos(ang) * 24,
                y: by + Math.sin(ang) * 24,
                vx: Math.cos(ang) * 14 + (Math.random() - 0.5) * 8,
                vy: Math.sin(ang) * 14 - 6 + (Math.random() - 0.5) * 8,
                age: 0,
                maxAge: 0.52,
                size: 0.78,
                kind: 'SMOKE_WISP',
              });
            }
          }
        }
      } else if (b.kind === 'AA_EMPLACEMENT') {
        b.turretFacing = normalizeAngle((b.turretFacing ?? 0) + 0.65 * dt);
      }
    }
  }

  // 3. Sector Capture Logic
  for (const sec of state.sectors) {
    let friendlyCapPower = 0;
    let hostileCapPower = 0;
    for (const sq of state.squads) {
      if (sq.soldiers.length === 0 || sq.isBroken || !UNIT_DEFS[sq.type].canCapture) continue;
      if (dist(sq.x, sq.y, sec.x, sec.y) <= sec.radius) {
        if (sq.faction === 'FRIENDLY') friendlyCapPower += 14 + sq.soldiers.length * 2;
        else hostileCapPower += 14 + sq.soldiers.length * 2;
      }
    }

    const net = friendlyCapPower - hostileCapPower;
    if (net !== 0) {
      const prevOwner = sec.owner;
      sec.captureProgress = clamp(sec.captureProgress + Math.sign(net) * Math.min(26, Math.abs(net)) * dt, -100, 100);
      if (sec.captureProgress >= 100 && prevOwner !== 'FRIENDLY') {
        sec.owner = 'FRIENDLY';
        state.stats.sectorsCaptured += 1;
        tacticalAudio.playSectorCaptured(true);
        addCallout(state, sec.x, sec.y, `${sec.code} SECURED`, 'BLUE');
      } else if (sec.captureProgress <= -100 && prevOwner !== 'HOSTILE') {
        sec.owner = 'HOSTILE';
        tacticalAudio.playSectorCaptured(false);
        addCallout(state, sec.x, sec.y, `${sec.code} LOST`, 'RED');
      } else if (Math.abs(sec.captureProgress) < 15 && prevOwner !== 'NEUTRAL') {
        sec.owner = 'NEUTRAL';
      }
    }
  }

  // 4. Update Smoke, Explosions, Callouts, Pings
  state.smokeClouds = state.smokeClouds.filter((s) => {
    s.remainingTime -= dt;
    return s.remainingTime > 0;
  });
  state.explosions = state.explosions.filter((e) => {
    e.age += dt;
    return e.age < e.maxAge;
  });
  state.callouts = state.callouts.filter((c) => {
    c.age += dt;
    c.y -= 18 * dt;
    return c.age < c.maxAge;
  });
  state.reconPings = state.reconPings.filter((p) => {
    p.remainingTime -= dt;
    return p.remainingTime > 0;
  });
  state.impacts = state.impacts.filter((imp) => {
    imp.age += dt;
    if (imp.kind === 'SMOKE_WISP') {
      imp.vx += 9 * dt;
      imp.vy -= 4.5 * dt;
    }
    imp.x += imp.vx * dt;
    imp.y += imp.vy * dt;
    const baseDrag = imp.kind === 'SMOKE_WISP' || imp.kind === 'DUST' ? 0.96 : 0.92;
    const drag = Math.pow(baseDrag, dt * 60);
    imp.vx *= drag;
    imp.vy *= drag;
    return imp.age < imp.maxAge;
  });
  if (state.impacts.length > 480) {
    state.impacts.splice(0, state.impacts.length - 480);
  }
  state.acoustics = state.acoustics.filter((ac) => {
    ac.age += dt;
    return ac.age < ac.maxAge;
  });

  // 4b. Ambient battle smoke plumes from damaged buildings & vehicle wrecks
  if (Math.random() < dt * 7) {
    for (const cas of state.casualties) {
      if (cas.isVehicle && isPointVisibleToFriendly(state, cas.x, cas.y) && Math.random() < 0.35) {
        state.impacts.push({
          id: `imp_${state.nextEntityId++}`,
          x: cas.x + (Math.random() - 0.5) * 12,
          y: cas.y + (Math.random() - 0.5) * 10,
          vx: 10 + Math.random() * 6,
          vy: -16 - Math.random() * 8,
          age: 0,
          maxAge: 1.4,
          kind: 'SMOKE_WISP',
        });
      }
    }
    for (const b of state.buildings) {
      if (b.hp > 0 && b.hp < b.maxHp * 0.55 && Math.random() < 0.25) {
        state.impacts.push({
          id: `imp_${state.nextEntityId++}`,
          x: b.x + b.w * (0.25 + Math.random() * 0.5),
          y: b.y + b.h * (0.25 + Math.random() * 0.5),
          vx: 12,
          vy: -18,
          age: 0,
          maxAge: 1.5,
          kind: 'SMOKE_WISP',
        });
      }
    }
  }

  const resupplyTick =
    Math.floor((state.stats.elapsedSeconds - dt) / 3.0) !==
    Math.floor(state.stats.elapsedSeconds / 3.0);

  // 5. Update Squads: Cooldowns, Reloads, Resupply, Bleeding, Suppression/Morale, Medic Aura, Movement, Combat
  for (const sq of state.squads) {
    if (sq.soldiers.length === 0) continue;
    const def = UNIT_DEFS[sq.type];

    // Check Logistics Resupply (near FOB, Supply Depot, owned Supply Sector, or MRAP/AAV-7 ammo carrier)
    const fob = state.buildings.find((b) => b.faction === sq.faction && b.isCommandBase && b.hp > 0);
    const nearFob = fob ? dist(sq.x, sq.y, fob.x + fob.w / 2, fob.y + fob.h / 2) <= 220 : false;
    const nearFieldHospital = state.buildings.some(
      (b) =>
        b.faction === sq.faction &&
        b.kind === 'FIELD_HOSPITAL' &&
        b.hp > 0 &&
        !b.isConstructing &&
        dist(sq.x, sq.y, b.x + b.w / 2, b.y + b.h / 2) <= (BUILDING_DEFS.FIELD_HOSPITAL.healRadius ?? 185)
    );
    const nearSupplyDepot = state.buildings.some(
      (b) =>
        b.faction === sq.faction &&
        b.kind === 'SUPPLY_DEPOT' &&
        b.hp > 0 &&
        !b.isConstructing &&
        dist(sq.x, sq.y, b.x + b.w / 2, b.y + b.h / 2) <= (BUILDING_DEFS.SUPPLY_DEPOT.resupplyRadius ?? 195)
    );
    const nearOwnedSector = state.sectors.some(
      (sec) => sec.owner === sq.faction && dist(sq.x, sq.y, sec.x, sec.y) <= sec.radius + 35
    );
    const nearAmmoCarrier =
      sq.type !== 'LIGHT_VEHICLE' &&
      sq.type !== 'AMPHIB_APC' &&
      state.squads.some(
        (ally) =>
          ally.faction === sq.faction &&
          (ally.type === 'LIGHT_VEHICLE' || ally.type === 'AMPHIB_APC') &&
          ally.soldiers.length > 0 &&
          dist(sq.x, sq.y, ally.x, ally.y) <= 135
      );
    sq.resupplying = nearFob || nearSupplyDepot || nearOwnedSector || nearAmmoCarrier;
    if (sq.resupplying && resupplyTick && sq.reserveMags < sq.maxReserveMags) {
      sq.reserveMags += 1;
      if (sq.magAmmo === 0 && sq.reloadTimer === 0) {
        sq.reserveMags -= 1;
        sq.reloadTimer = def.reloadTime;
      }
    }

    // Automatic field casualty reinforcement near friendly FOB or Field Hospital
    if (
      !def.isVehicle &&
      resupplyTick &&
      (nearFob || nearFieldHospital) &&
      sq.soldiers.length > 0 &&
      sq.soldiers.length < def.squadSize &&
      !sq.isBroken
    ) {
      const reinforceCost = 35;
      const hasMp =
        sq.faction === 'FRIENDLY'
          ? state.friendlyManpower >= reinforceCost
          : state.hostileManpower >= reinforceCost;
      if (hasMp) {
        if (sq.faction === 'FRIENDLY') state.friendlyManpower -= reinforceCost;
        else state.hostileManpower -= reinforceCost;
        const idx = sq.soldiers.length;
        const ox = (Math.random() - 0.5) * 18;
        const oy = (Math.random() - 0.5) * 18;
        sq.soldiers.push({
          id: `sol_${state.nextEntityId++}`,
          role: idx === 1 && sq.type === 'RIFLE' ? 'SAW_GUNNER' : 'RIFLEMAN',
          hp: def.hpPerSoldier,
          maxHp: def.hpPerSoldier,
          x: sq.x + ox,
          y: sq.y + oy,
          facing: sq.facing,
          offsetX: ox,
          offsetY: oy,
          targetOffsetX: ox,
          targetOffsetY: oy,
          fireCooldown: 0.4,
          muzzleFlashTimer: 0,
          flinchTimer: 0,
          actionTimer: 0,
          stanceBlend: 0,
          coverLevel: sq.coverLevel,
          bleeding: false,
        });
        if (sq.faction === 'FRIENDLY') {
          addCallout(state, sq.x, sq.y, 'REINFORCED', 'GREEN');
        }
      }
    }

    // Reload timer
    if (sq.reloadTimer > 0) {
      sq.reloadTimer = Math.max(0, sq.reloadTimer - dt);
      if (sq.reloadTimer === 0) {
        sq.magAmmo = sq.maxMagAmmo;
      }
    }

    // Ability cooldowns
    for (const key of Object.keys(sq.abilityCooldowns) as AbilityId[]) {
      const v = sq.abilityCooldowns[key] ?? 0;
      if (v > 0) sq.abilityCooldowns[key] = Math.max(0, v - dt);
    }

    if (sq.flankedTimer > 0) sq.flankedTimer = Math.max(0, sq.flankedTimer - dt);
    if (sq.recoilTimer > 0) sq.recoilTimer = Math.max(0, sq.recoilTimer - dt);

    // Suppression decay & Morale recovery
    const timeSinceHit = state.stats.elapsedSeconds - sq.lastHitTime;
    const decayRate = timeSinceHit > 2.2 ? 14 + sq.veterancy * 2 : 5;
    sq.suppression = Math.max(0, sq.suppression - decayRate * dt);

    const supState = getSuppressionState(sq.suppression);
    if (supState === 'PINNED' && !def.isVehicle) {
      sq.morale = Math.max(0, sq.morale - 3.6 * dt);
    } else if (timeSinceHit > 3.5) {
      sq.morale = Math.min(100, sq.morale + 5.5 * dt);
    }

    if (sq.veterancy >= 3 && timeSinceHit > 5.0 && !def.isVehicle) {
      for (const sol of sq.soldiers) {
        if (sol.hp < sol.maxHp) sol.hp = Math.min(sol.maxHp, sol.hp + 2.2 * dt);
      }
    }

    if (sq.isBroken && sq.morale >= 55) {
      sq.isBroken = false;
      sq.order = 'IDLE';
      sq.targetPos = null;
      if (sq.faction === 'FRIENDLY') {
        addCallout(state, sq.x, sq.y, 'REGROUPED', 'GREEN');
      }
    }

    // Bleeding drain & field buddy-aid stabilization in cover on wounded infantry
    if (!def.isVehicle) {
      const canBuddyAid = timeSinceHit > 4.5 && sq.coverLevel !== 'NONE' && supState === 'CLEAR' && !sq.isBroken;
      for (let sIdx = sq.soldiers.length - 1; sIdx >= 0; sIdx--) {
        const sol = sq.soldiers[sIdx];
        if (sol.bleeding) {
          if (canBuddyAid && Math.random() < dt * 0.45) {
            sol.bleeding = false;
            continue;
          }
          sol.hp -= 1.0 * dt;
          if (sol.hp <= 0) {
            state.casualties.push({
              id: `cas_${state.nextEntityId++}`,
              x: sol.x,
              y: sol.y,
              rotation: Math.random() * Math.PI * 2,
              faction: sq.faction,
            });
            sq.soldiers.splice(sIdx, 1);
            sq.morale = Math.max(0, sq.morale - 14);
            if (sq.faction === 'FRIENDLY') {
              state.stats.friendlyCasualties += 1;
              if (sq.soldiers.length === 0) state.stats.squadsLost += 1;
            } else {
              state.stats.hostileCasualties += 1;
            }
          }
        }
      }
      if (sq.soldiers.length === 0) {
        if (sq.garrisonBuildingId) ejectSquadFromBuilding(state, sq);
        state.selectedSquadIds = state.selectedSquadIds.filter((id) => id !== sq.id);
        continue;
      }
    } else if (sq.soldiers[0] && sq.soldiers[0].hp < sq.soldiers[0].maxHp * 0.52 && Math.random() < dt * 8) {
      // Damaged vehicle emits dark engine smoke
      if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, sq.x, sq.y)) {
        state.impacts.push({
          id: `imp_${state.nextEntityId++}`,
          x: sq.x + Math.cos(sq.facing) * 12 + (Math.random() - 0.5) * 6,
          y: sq.y + Math.sin(sq.facing) * 12 + (Math.random() - 0.5) * 6,
          vx: 8,
          vy: -15,
          age: 0,
          maxAge: 1.05,
          kind: 'SMOKE_WISP',
        });
      }
    }

    // Medic passive aura (stops bleeding + heals + rallies)
    sq.isHealing = false;
    if (sq.type === 'MEDIC' && !sq.isBroken) {
      for (const ally of state.squads) {
        if (ally.faction !== sq.faction || ally.soldiers.length === 0 || UNIT_DEFS[ally.type].isVehicle) continue;
        if (dist(sq.x, sq.y, ally.x, ally.y) <= 130) {
          ally.suppression = Math.max(0, ally.suppression - 16 * dt);
          ally.morale = Math.min(100, ally.morale + 6 * dt);
          for (const sol of ally.soldiers) {
            if (sol.bleeding || sol.hp < sol.maxHp) {
              sq.isHealing = true;
            }
            sol.bleeding = false;
            if (sol.hp < sol.maxHp) {
              sol.hp = Math.min(sol.maxHp, sol.hp + 5.0 * dt);
            }
          }
        }
      }
    }

    // Combat Engineer & Pioneer Builder construction + field repair
    let isConstructingOrRepairing = false;
    if ((sq.type === 'BUILDER' || sq.type === 'ENGINEER') && !sq.isBroken && sq.order === 'CONSTRUCT' && sq.targetBuildId) {
      const targetB = state.buildings.find((b) => b.id === sq.targetBuildId && b.hp > 0 && b.faction === sq.faction);
      if (!targetB || (!targetB.isConstructing && targetB.hp >= targetB.maxHp)) {
        sq.order = 'IDLE';
        sq.targetBuildId = null;
        sq.targetPos = null;
      } else {
        const bx = targetB.x + targetB.w / 2;
        const by = targetB.y + targetB.h / 2;
        const reach = Math.max(targetB.w, targetB.h) * 0.5 + 34;
        if (dist(sq.x, sq.y, bx, by) <= reach) {
          isConstructingOrRepairing = true;
          sq.isHealing = true;
          sq.targetPos = null;
          sq.facing = Math.atan2(by - sq.y, bx - sq.x);
          const rateMult = sq.type === 'BUILDER' ? 1.0 : 0.7;
          if (targetB.isConstructing) {
            const totalT = targetB.buildTime ?? 8;
            targetB.buildProgress = Math.min(1, (targetB.buildProgress ?? 0) + (dt * rateMult) / totalT);
            targetB.hp = Math.min(
              targetB.maxHp,
              Math.max(targetB.hp, Math.round(targetB.maxHp * (0.2 + targetB.buildProgress * 0.8)))
            );
            if (targetB.buildProgress >= 1) {
              targetB.isConstructing = false;
              targetB.buildProgress = 1;
              targetB.hp = targetB.maxHp;
              sq.order = 'IDLE';
              sq.targetBuildId = null;
              if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, bx, by)) {
                tacticalAudio.playBuildComplete();
                addCallout(state, bx, by, 'STRUCTURE ONLINE', 'GREEN');
              }
            }
          } else {
            targetB.hp = Math.min(targetB.maxHp, targetB.hp + 28 * rateMult * dt);
          }

          if (Math.random() < dt * 10 && (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, bx, by))) {
            state.impacts.push({
              id: `imp_${state.nextEntityId++}`,
              x: sq.x + Math.cos(sq.facing) * 10 + (Math.random() - 0.5) * 8,
              y: sq.y + Math.sin(sq.facing) * 10 + (Math.random() - 0.5) * 8,
              vx: (Math.random() - 0.5) * 38,
              vy: (Math.random() - 0.5) * 38,
              age: 0,
              maxAge: 0.24,
              kind: 'SPARK',
            });
          }
        }
      }
    }

    if ((sq.type === 'ENGINEER' || sq.type === 'BUILDER') && !sq.isBroken && sq.order === 'IDLE') {
      for (const ally of state.squads) {
        if (ally.faction !== sq.faction || ally.soldiers.length === 0 || !UNIT_DEFS[ally.type].isVehicle) continue;
        if (dist(sq.x, sq.y, ally.x, ally.y) <= 130 && ally.soldiers[0].hp < ally.soldiers[0].maxHp) {
          sq.isHealing = true;
          ally.soldiers[0].hp = Math.min(ally.soldiers[0].maxHp, ally.soldiers[0].hp + (sq.type === 'ENGINEER' ? 16 : 11) * dt);
          if (Math.random() < dt * 8 && (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, ally.x, ally.y))) {
            state.impacts.push({
              id: `imp_${state.nextEntityId++}`,
              x: ally.x + (Math.random() - 0.5) * 14,
              y: ally.y + (Math.random() - 0.5) * 14,
              vx: (Math.random() - 0.5) * 35,
              vy: (Math.random() - 0.5) * 35,
              age: 0,
              maxAge: 0.22,
              kind: 'SPARK',
            });
          }
        }
      }
      for (const b of state.buildings) {
        if (b.faction === sq.faction && b.hp > 0 && (b.hp < b.maxHp || b.isConstructing)) {
          const bx = b.x + b.w / 2;
          const by = b.y + b.h / 2;
          if (dist(sq.x, sq.y, bx, by) <= b.w * 0.65 + 90) {
            sq.isHealing = true;
            if (b.isConstructing) {
              const totalT = b.buildTime ?? 8;
              b.buildProgress = Math.min(1, (b.buildProgress ?? 0) + (dt * (sq.type === 'BUILDER' ? 0.9 : 0.6)) / totalT);
              b.hp = Math.min(b.maxHp, Math.max(b.hp, Math.round(b.maxHp * (0.2 + b.buildProgress * 0.8))));
              if (b.buildProgress >= 1) {
                b.isConstructing = false;
                b.buildProgress = 1;
                b.hp = b.maxHp;
                if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, bx, by)) {
                  tacticalAudio.playBuildComplete();
                }
              }
            } else {
              b.hp = Math.min(b.maxHp, b.hp + 18 * dt);
            }
          }
        }
      }
    }

    updateCoverForSquad(state, sq);

    // Find valid enemy target in range (or focused enemy)
    let enemyTarget: Squad | null = null;
    let buildingTarget: Building | null = null;

    const isIndirect = def.type === 'MORTAR' || def.type === 'MLRS' || def.type === 'SPG';
    if (sq.stance !== 'HOLD_FIRE' && !sq.isBroken && !isConstructingOrRepairing) {
      // Check focused enemy first
      if (sq.targetEnemyId) {
        const focused = state.squads.find((e) => e.id === sq.targetEnemyId && e.faction !== sq.faction && e.soldiers.length > 0);
        if (focused) {
          const d = dist(sq.x, sq.y, focused.x, focused.y);
          const losOk =
            isIndirect ||
            def.isAircraft ||
            UNIT_DEFS[focused.type].isAircraft ||
            hasLineOfSight(state, sq.x, sq.y, focused.x, focused.y, [sq.garrisonBuildingId, focused.garrisonBuildingId]);
          if (d <= def.attackRange && (!def.minRange || d >= def.minRange) && losOk) {
            enemyTarget = focused;
          }
        }
      }

      if (!enemyTarget) {
        let bestScore = Infinity;
        for (const other of state.squads) {
          if (other.faction === sq.faction || other.soldiers.length === 0) continue;
          const d = dist(sq.x, sq.y, other.x, other.y);
          if (d > def.attackRange) continue;
          if (def.minRange && d < def.minRange) continue;
          const otherDef = UNIT_DEFS[other.type];
          const losOk =
            isIndirect ||
            def.isAircraft ||
            otherDef.isAircraft ||
            hasLineOfSight(state, sq.x, sq.y, other.x, other.y, [sq.garrisonBuildingId, other.garrisonBuildingId]);
          if (!losOk) continue;
          let score = d;
          if ((sq.type === 'ATGM_TEAM' || sq.type === 'REAPER' || sq.type === 'STRYKER') && otherDef.isVehicle && !otherDef.isAircraft) {
            score = d * 0.55;
          } else if (sq.type === 'BREACHER' && other.garrisonBuildingId) {
            score = d * 0.7;
          } else if (sq.type === 'AA_TANK' && otherDef.isAircraft) {
            score = d * 0.4;
          }
          if (score < bestScore) {
            bestScore = score;
            enemyTarget = other;
          }
        }
      }

      // Check enemy FOB if no enemy squads in sight
      if (!enemyTarget && def.armorPen >= 0.3) {
        for (const b of state.buildings) {
          if (b.faction !== sq.faction && b.faction !== 'NEUTRAL' && b.hp > 0) {
            const bx = b.x + b.w / 2;
            const by = b.y + b.h / 2;
            const d = dist(sq.x, sq.y, bx, by);
            if (d <= def.attackRange + 30 && (!def.minRange || d >= def.minRange)) {
              buildingTarget = b;
              break;
            }
          }
        }
      }
    }

    // Movement
    const shouldMove =
      sq.targetPos !== null &&
      !sq.garrisonBuildingId &&
      (sq.order === 'MOVE' ||
        sq.order === 'GARRISON' ||
        sq.order === 'RETREAT' ||
        sq.order === 'CONSTRUCT' ||
        (sq.order === 'ATTACK_MOVE' && !enemyTarget && !buildingTarget));

    if (shouldMove && sq.targetPos) {
      // Packing up tripod weapons before moving
      if (def.setupTime && sq.isSetup) {
        sq.isSetup = false;
        sq.setupProgress = 0;
      }

      const dx = sq.targetPos.x - sq.x;
      const dy = sq.targetPos.y - sq.y;
      const d = Math.hypot(dx, dy);

      if (d < 10) {
        if (sq.order === 'GARRISON' && sq.targetEnemyId) {
          const b = state.buildings.find((bld) => bld.id === sq.targetEnemyId && bld.hp > 0);
          if (b && b.garrisonedSquadIds.length < b.garrisonCapacity && (b.faction === 'NEUTRAL' || b.faction === sq.faction)) {
            b.garrisonedSquadIds.push(sq.id);
            b.faction = sq.faction;
            sq.garrisonBuildingId = b.id;
            sq.x = b.x + b.w / 2;
            sq.y = b.y + b.h / 2;
            sq.targetPos = null;
            sq.order = 'IDLE';
            sq.targetEnemyId = null;
          } else {
            sq.targetPos = null;
            sq.order = 'IDLE';
            sq.targetEnemyId = null;
          }
        } else if (sq.waypoints.length > 0) {
          sq.targetPos = sq.waypoints.shift() ?? null;
        } else {
          sq.targetPos = null;
          sq.order = 'IDLE';
        }
      } else {
        const isRetreating = sq.order === 'RETREAT';
        const supMoveMult =
          sq.isBroken || isRetreating ? 1.32 : supState === 'PINNED' ? 0.22 : supState === 'SUPPRESSED' ? 0.65 : 1.0;
        const postureMult = !def.isVehicle && sq.posture === 'PRONE' && !isRetreating ? 0.45 : 1.0;
        const fatigueMult = !def.isVehicle && sq.stamina < 20 && !isRetreating ? 0.78 : 1.0;
        const curWater = !def.isAircraft ? isPointInWaterAndBridge(state, sq.x, sq.y) : { inWater: false, onBridge: false, isFord: false };
        const isSwimming = Boolean(def.isAmphibious && curWater.inWater && !curWater.onBridge);
        const fordMult = curWater.isFord ? 0.64 : isSwimming ? 0.78 : 1.0;
        const vetSpeedMult = 1 + sq.veterancy * 0.05;
        const desiredSpeed = def.speed * supMoveMult * postureMult * fatigueMult * fordMult * vetSpeedMult;

        // Smooth acceleration & suspension pitch tilt
        const accelRate = def.isVehicle ? (def.isAircraft ? 320 : 210) : 420;
        const prevSpeed = sq.currentSpeed;
        if (sq.currentSpeed < desiredSpeed) {
          sq.currentSpeed = Math.min(desiredSpeed, sq.currentSpeed + accelRate * dt);
        } else {
          sq.currentSpeed = Math.max(desiredSpeed, sq.currentSpeed - accelRate * 1.4 * dt);
        }
        const accelDelta = (sq.currentSpeed - prevSpeed) / Math.max(0.001, dt);
        const targetPitch = clamp(accelDelta * 0.00025, -0.045, 0.045);
        sq.pitchTilt += (targetPitch - sq.pitchTilt) * Math.min(1, dt * 8);

        const stepDist = Math.min(d, Math.max(18, sq.currentSpeed) * dt);
        const nx = sq.x + (dx / d) * stepDist;
        const ny = sq.y + (dy / d) * stepDist;

        // Drain stamina while marching
        if (!def.isVehicle && !isRetreating) {
          sq.stamina = Math.max(0, sq.stamina - def.staminaDrain * dt);
        }

        // Avoid walking straight through solid buildings or deep water unless aircraft/amphibious/garrisoning
        const isDeepWater = (px: number, py: number) => {
          if (def.isAircraft || def.isAmphibious) return false;
          const wi = isPointInWaterAndBridge(state, px, py);
          return wi.inWater && !wi.onBridge;
        };
        const isBuildingBlocked = (px: number, py: number) => {
          if (sq.order === 'GARRISON' || def.isAircraft) return false;
          for (const b of state.buildings) {
            if (b.hp <= 0) continue;
            if (px > b.x - 10 && px < b.x + b.w + 10 && py > b.y - 10 && py < b.y + b.h + 10) {
              return true;
            }
          }
          return false;
        };

        const blocked = isBuildingBlocked(nx, ny) || isDeepWater(nx, ny);

        if (!blocked) {
          sq.x = clamp(nx, 24, state.width - 24);
          sq.y = clamp(ny, 24, state.height - 24);
        } else {
          // Slide around building edge or riverbank
          const slideX = clamp(sq.x + (dx / d) * stepDist, 24, state.width - 24);
          const slideY = clamp(sq.y + (dy / d) * stepDist, 24, state.height - 24);
          const xBlocked = isBuildingBlocked(slideX, sq.y) || isDeepWater(slideX, sq.y);
          const yBlocked = isBuildingBlocked(sq.x, slideY) || isDeepWater(sq.x, slideY);
          if (!xBlocked) sq.x = slideX;
          else if (!yBlocked) sq.y = slideY;
          else if (isDeepWater(nx, ny) && sq.targetPos) {
            // Re-route via nearest bridge/ford
            const bridgePt = findBestBridgeCrossing(state, sq.x, sq.y, sq.targetPos.x, sq.targetPos.y);
            if (bridgePt && dist(sq.x, sq.y, bridgePt.x, bridgePt.y) > 45) {
              sq.waypoints.unshift(sq.targetPos);
              sq.targetPos = bridgePt;
            }
          } else {
            const altY = clamp(sq.y + (dy >= 0 ? 1 : -1) * stepDist, 24, state.height - 24);
            if (!isDeepWater(sq.x, altY)) sq.y = altY;
          }
        }
        const targetHullAngle = Math.atan2(dy, dx);
        if (def.isVehicle) {
          const turnDiff = normalizeAngle(targetHullAngle - sq.facing);
          const turnRate = (def.isAircraft ? 4.4 : 3.2) * dt;
          sq.facing = normalizeAngle(sq.facing + clamp(turnDiff, -turnRate, turnRate));
          const targetRoll = clamp(turnDiff * (def.isAircraft ? 0.38 : 0.08), -0.34, 0.34);
          sq.rollTilt = (sq.rollTilt ?? 0) + (targetRoll - (sq.rollTilt ?? 0)) * Math.min(1, dt * 7.5);
          sq.trackPhase += stepDist;
          sq.trackDist = (sq.trackDist ?? 0) + stepDist;
          if (!def.isAircraft && !curWater.inWater && sq.trackDist >= 10) {
            sq.trackDist -= 10;
            const trackRadius =
              sq.type === 'TANK' || sq.type === 'SPG'
                ? 15
                : sq.type === 'IFV' || sq.type === 'AA_TANK' || sq.type === 'AMPHIB_APC'
                ? 13
                : sq.type === 'STRYKER' || sq.type === 'MLRS'
                ? 12
                : 9;
            pushDecal(state, {
              id: `dec_${state.nextEntityId++}`,
              x: sq.x,
              y: sq.y,
              radius: trackRadius,
              rotation: sq.facing,
              kind: 'TRACK',
            });
          }
          if ((curWater.isFord || isSwimming || Math.random() < dt * 16) && (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, sq.x, sq.y))) {
            state.impacts.push({
              id: `imp_${state.nextEntityId++}`,
              x: sq.x - Math.cos(sq.facing) * (def.isAircraft ? 6 : 16) + (Math.random() - 0.5) * 12,
              y: sq.y - Math.sin(sq.facing) * (def.isAircraft ? 6 : 16) + (Math.random() - 0.5) * 12,
              vx: (Math.random() - 0.5) * (def.isAircraft ? 26 : 16),
              vy: (Math.random() - 0.5) * (def.isAircraft ? 26 : 16),
              age: 0,
              maxAge: isSwimming || curWater.isFord ? 0.65 : 0.55,
              size: isSwimming || curWater.isFord ? 1.15 : 0.85,
              kind: isSwimming || curWater.isFord ? 'WATER_SPLASH' : 'DUST',
            });
          }
        } else {
          const turnDiff = normalizeAngle(targetHullAngle - sq.facing);
          const turnRate = 13 * dt;
          sq.facing = normalizeAngle(sq.facing + clamp(turnDiff, -turnRate, turnRate));
          if (curWater.isFord && Math.random() < dt * 10 && (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, sq.x, sq.y))) {
            state.impacts.push({
              id: `imp_${state.nextEntityId++}`,
              x: sq.x + (Math.random() - 0.5) * 14,
              y: sq.y + (Math.random() - 0.5) * 14,
              vx: (Math.random() - 0.5) * 18,
              vy: (Math.random() - 0.5) * 18,
              age: 0,
              maxAge: 0.42,
              kind: 'WATER_SPLASH',
            });
          }
        }
      }
    } else {
      // Smoothly decelerate to stop when stationary
      sq.currentSpeed = Math.max(0, sq.currentSpeed - 320 * dt);
      sq.pitchTilt *= Math.max(0, 1 - dt * 10);
      sq.rollTilt = (sq.rollTilt ?? 0) * Math.max(0, 1 - dt * 7);
      // Recover stamina when stationary / in cover
      if (!def.isVehicle) {
        sq.stamina = Math.min(100, sq.stamina + (sq.coverLevel !== 'NONE' ? 14 : 10) * dt);
      }
      if (def.setupTime && !sq.isSetup && !sq.isBroken) {
        sq.setupProgress += dt;
        if (sq.setupProgress >= def.setupTime) {
          sq.isSetup = true;
        }
      }
    }

    // Update individual soldier dynamic formations (cover line vs tactical wedge) & smooth stanceBlend
    const solCount = sq.soldiers.length;
    const isProneState = !def.isVehicle && (supState === 'PINNED' || sq.posture === 'PRONE');
    for (let idx = 0; idx < solCount; idx++) {
      const sol = sq.soldiers[idx];
      const targetBlend = isProneState ? 1 : 0;
      sol.stanceBlend += (targetBlend - sol.stanceBlend) * Math.min(1, dt * 6.5);
      if (!def.isVehicle) {
        if (sq.coverAngle !== null && !shouldMove) {
          // Snap shoulder-to-shoulder behind directional sandbag/barrier
          const perp = sq.coverAngle + Math.PI / 2;
          const span = (idx - (solCount - 1) / 2) * 8.5;
          sol.targetOffsetX = Math.cos(perp) * span - Math.cos(sq.coverAngle) * 4.5;
          sol.targetOffsetY = Math.sin(perp) * span - Math.sin(sq.coverAngle) * 4.5;
        } else {
          // Tactical fireteam wedge / skirmish dispersion oriented to sq.facing
          const side = idx === 0 ? 0 : idx % 2 === 1 ? 1 : -1;
          const rank = idx === 0 ? 0 : Math.ceil(idx / 2);
          const localForward = 7 - rank * 8.5;
          const localSide = side * rank * 8;
          const cosF = Math.cos(sq.facing);
          const sinF = Math.sin(sq.facing);
          sol.targetOffsetX = cosF * localForward - sinF * localSide;
          sol.targetOffsetY = sinF * localForward + cosF * localSide;
        }
        const lerp = Math.min(1, dt * 6.5);
        sol.offsetX += (sol.targetOffsetX - sol.offsetX) * lerp;
        sol.offsetY += (sol.targetOffsetY - sol.offsetY) * lerp;
      }

      sol.x = sq.x + sol.offsetX;
      sol.y = sq.y + sol.offsetY;
      sol.coverLevel = sq.coverLevel;
      const desiredSolFacing =
        sq.coverAngle !== null && !shouldMove && !enemyTarget ? sq.coverAngle : sq.facing;
      const fDiff = normalizeAngle(desiredSolFacing - sol.facing);
      sol.facing = normalizeAngle(sol.facing + clamp(fDiff, -(9.5 + idx * 0.6) * dt, (9.5 + idx * 0.6) * dt));
      if (sol.muzzleFlashTimer > 0) sol.muzzleFlashTimer = Math.max(0, sol.muzzleFlashTimer - dt);
      if (sol.flinchTimer > 0) sol.flinchTimer = Math.max(0, sol.flinchTimer - dt);
      if (sol.actionTimer > 0) sol.actionTimer = Math.max(0, sol.actionTimer - dt);
    }

    // Check Suppressive Fire target if no direct spotted enemy
    let suppressPoint: Vec2 | null = null;
    if (
      !enemyTarget &&
      !buildingTarget &&
      sq.order === 'SUPPRESS_ZONE' &&
      sq.suppressTarget &&
      sq.stance !== 'HOLD_FIRE' &&
      !sq.isBroken
    ) {
      const sd = dist(sq.x, sq.y, sq.suppressTarget.x, sq.suppressTarget.y);
      if (sd <= def.attackRange + 40 && (!def.minRange || sd >= def.minRange)) {
        suppressPoint = sq.suppressTarget;
      }
    }

    // Realign vehicle turret toward hull heading when not engaging targets
    if (def.isVehicle && !enemyTarget && !buildingTarget && !suppressPoint) {
      const resetDiff = normalizeAngle(sq.facing - sq.turretFacing);
      sq.turretFacing = normalizeAngle(sq.turretFacing + clamp(resetDiff, -2.8 * dt, 2.8 * dt));
    }

    // Firing weapons (blocked while reloading or out of ammo)
    if (
      (enemyTarget || buildingTarget || suppressPoint) &&
      (sq.isSetup || sq.garrisonBuildingId) &&
      sq.reloadTimer <= 0 &&
      sq.magAmmo > 0
    ) {
      const tx = enemyTarget
        ? enemyTarget.x
        : buildingTarget
        ? buildingTarget.x + buildingTarget.w / 2
        : suppressPoint!.x;
      const ty = enemyTarget
        ? enemyTarget.y
        : buildingTarget
        ? buildingTarget.y + buildingTarget.h / 2
        : suppressPoint!.y;
      const desiredTurret = Math.atan2(ty - sq.y, tx - sq.x);
      if (def.isVehicle) {
        const tDiff = normalizeAngle(desiredTurret - sq.turretFacing);
        sq.turretFacing = normalizeAngle(sq.turretFacing + clamp(tDiff, -5.5 * dt, 5.5 * dt));
      } else {
        const fDiff = normalizeAngle(desiredTurret - sq.facing);
        sq.facing = normalizeAngle(sq.facing + clamp(fDiff, -14 * dt, 14 * dt));
        sq.turretFacing = sq.facing;
      }

      const fireDelayMult = (supState === 'PINNED' ? 2.2 : supState === 'SUPPRESSED' ? 1.45 : 1.0) * (1 - sq.veterancy * 0.05);

      for (const sol of sq.soldiers) {
        if (sq.reloadTimer > 0 || sq.magAmmo <= 0) break;
        sol.fireCooldown -= dt;
        if (sol.fireCooldown <= 0) {
          const isSaw = sol.role === 'SAW_GUNNER';
          sol.fireCooldown =
            def.fireInterval * (isSaw ? 0.65 : 1.0) * fireDelayMult * (0.85 + Math.random() * 0.3);
          sol.muzzleFlashTimer = 0.08;
          sq.magAmmo = Math.max(0, sq.magAmmo - 1);

          const accPenalty =
            (supState === 'PINNED' ? 0.35 : supState === 'SUPPRESSED' ? 0.7 : 1.0) *
            (!def.isVehicle && sq.posture === 'PRONE' ? 1.12 : 1.0) *
            (!def.isVehicle && sq.stamina < 20 ? 0.85 : 1.0) *
            (1 + sq.veterancy * 0.06);
          const scatter =
            Math.max(4, (1 - Math.min(0.96, def.accuracy * accPenalty)) * 34) +
            (suppressPoint ? 24 : 0);
          const aimX = tx + (Math.random() - 0.5) * scatter;
          const aimY = ty + (Math.random() - 0.5) * scatter;
          const angle = Math.atan2(aimY - sol.y, aimX - sol.x);

          let projKind: Projectile['kind'] = isSaw ? 'TRACER_MG' : 'BULLET';
          let speed = isSaw ? 620 : 560;
          let splash = 0;

          if (sq.type === 'HMG' || sq.type === 'LIGHT_VEHICLE') {
            projKind = 'TRACER_MG';
            speed = 640;
            if (sq.type === 'LIGHT_VEHICLE') sq.recoilTimer = 0.08;
          } else if (sq.type === 'AMPHIB_APC') {
            projKind = 'GRENADE_40MM';
            speed = 365;
            splash = 24;
            sq.recoilTimer = 0.14;
          } else if (sq.type === 'BREACHER') {
            projKind = 'SHOTGUN';
            speed = 610;
            splash = 10;
          } else if (sq.type === 'ATGM_TEAM') {
            projKind = 'JAVELIN';
            speed = 340;
            splash = 26;
            sq.recoilTimer = 0.25;
          } else if (sq.type === 'STRYKER') {
            projKind = 'TANK_SHELL';
            speed = 620;
            splash = 26;
            sq.recoilTimer = 0.24;
          } else if (sq.type === 'REAPER') {
            projKind = 'HELLFIRE';
            speed = 410;
            splash = 30;
            sq.recoilTimer = 0.15;
          } else if (sq.type === 'SPEC_OPS') {
            projKind = 'BULLET';
            speed = 640;
          } else if (sq.type === 'AA_TANK') {
            projKind = 'AUTOCANNON';
            speed = 735;
            splash = 12;
            sq.recoilTimer = 0.08;
          } else if (sq.type === 'IFV') {
            projKind = 'AUTOCANNON';
            speed = 690;
            splash = 14;
            sq.recoilTimer = 0.12;
          } else if (sq.type === 'HELI') {
            projKind = 'CHAINGUN';
            speed = 680;
            splash = 16;
            sq.recoilTimer = 0.09;
          } else if (sq.type === 'TANK') {
            projKind = 'TANK_SHELL';
            speed = 590;
            splash = 36;
            sq.recoilTimer = 0.28;
          } else if (sq.type === 'SPG') {
            projKind = 'HOWITZER_155';
            speed = 255;
            splash = 76;
            sq.recoilTimer = 0.38;
          } else if (sq.type === 'MARKSMAN') {
            projKind = 'SNIPER';
            speed = 780;
          } else if (sq.type === 'ANTI_ARMOR') {
            projKind = 'ROCKET';
            speed = 380;
            splash = 24;
          } else if (sq.type === 'GRENADIER') {
            projKind = 'GRENADE_40MM';
            speed = 295;
            splash = 34;
          } else if (sq.type === 'MLRS') {
            projKind = 'MLRS_ROCKET';
            speed = 330;
            splash = 68;
            sq.recoilTimer = 0.34;
          } else if (sq.type === 'MORTAR') {
            projKind = 'MORTAR_HE';
            speed = 210;
            splash = 56;
          }

          const isTargetAir = enemyTarget ? UNIT_DEFS[enemyTarget.type].isAircraft : false;
          const aaBonusDmg = sq.type === 'AA_TANK' && isTargetAir ? 1.6 : 1.0;
          const breacherBonusDmg = sq.type === 'BREACHER' && enemyTarget?.garrisonBuildingId ? 1.4 : 1.0;

          state.projectiles.push({
            id: `prj_${state.nextEntityId++}`,
            faction: sq.faction,
            kind: projKind,
            startX: sol.x,
            startY: sol.y,
            x: sol.x,
            y: sol.y,
            targetX: aimX,
            targetY: aimY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            speed,
            progress: 0,
            totalDist: Math.max(10, dist(sol.x, sol.y, aimX, aimY)),
            damage: def.damagePerShot * aaBonusDmg * breacherBonusDmg,
            suppression: def.suppressionPerShot * (isSaw ? 1.4 : 1.0),
            armorPen: def.armorPen,
            splashRadius: splash,
            targetSquadId: enemyTarget?.id,
            shooterSquadId: sq.id,
          });

          const muzzleDir = def.isVehicle ? sq.turretFacing : sq.facing;
          if (projKind === 'TANK_SHELL' || projKind === 'HOWITZER_155') {
            sq.pitchTilt = clamp(sq.pitchTilt - 0.045, -0.06, 0.06);
          }
          if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, sol.x, sol.y)) {
            if (
              projKind === 'BULLET' ||
              projKind === 'TRACER_MG' ||
              projKind === 'SNIPER' ||
              projKind === 'AUTOCANNON' ||
              projKind === 'SHOTGUN'
            ) {
              const ejectAng = muzzleDir + Math.PI / 2 + (Math.random() - 0.5) * 0.45;
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: sol.x + Math.cos(muzzleDir) * 3,
                y: sol.y + Math.sin(muzzleDir) * 3,
                vx: Math.cos(ejectAng) * (22 + Math.random() * 16),
                vy: Math.sin(ejectAng) * (22 + Math.random() * 16),
                age: 0,
                maxAge: 0.34,
                size: projKind === 'AUTOCANNON' ? 1.4 : 1.0,
                rot: Math.random() * Math.PI * 2,
                kind: 'CASING',
              });
            }
            // Discarding sabot petals separating forward & laterally when firing APFSDS 120mm/105mm rounds
            if (projKind === 'TANK_SHELL') {
              for (const side of [-1, 1]) {
                const pAng = muzzleDir + side * (0.28 + Math.random() * 0.14);
                state.impacts.push({
                  id: `imp_${state.nextEntityId++}`,
                  x: sol.x + Math.cos(muzzleDir) * 38,
                  y: sol.y + Math.sin(muzzleDir) * 38,
                  vx: Math.cos(pAng) * 145,
                  vy: Math.sin(pAng) * 145,
                  age: 0,
                  maxAge: 0.24,
                  size: 1.35,
                  kind: 'SPARK',
                });
              }
            }
            if (
              projKind === 'TRACER_MG' ||
              projKind === 'AUTOCANNON' ||
              projKind === 'CHAINGUN' ||
              projKind === 'ROCKET' ||
              projKind === 'JAVELIN' ||
              projKind === 'HELLFIRE' ||
              projKind === 'MLRS_ROCKET' ||
              projKind === 'TANK_SHELL' ||
              projKind === 'HOWITZER_155' ||
              projKind === 'MORTAR_HE' ||
              projKind === 'SNIPER' ||
              projKind === 'SHOTGUN'
            ) {
              const isHeavyBlast =
                projKind === 'TANK_SHELL' ||
                projKind === 'MLRS_ROCKET' ||
                projKind === 'HOWITZER_155' ||
                projKind === 'JAVELIN';
              const smokeCount = isHeavyBlast ? 4 : 1;
              const muzzleDist =
                projKind === 'TANK_SHELL' || projKind === 'HOWITZER_155'
                  ? 38
                  : def.isVehicle
                  ? 25
                  : 10;
              for (let si = 0; si < smokeCount; si++) {
                const sidePort = isHeavyBlast && si >= 2 ? (si === 2 ? -1.35 : 1.35) : 0;
                const sAng = muzzleDir + sidePort + (Math.random() - 0.5) * 0.3;
                const sSpd = isHeavyBlast && si >= 2 ? 36 + Math.random() * 14 : 18 + si * 9;
                state.impacts.push({
                  id: `imp_${state.nextEntityId++}`,
                  x: sol.x + Math.cos(muzzleDir) * muzzleDist,
                  y: sol.y + Math.sin(muzzleDir) * muzzleDist,
                  vx: Math.cos(sAng) * sSpd + (Math.random() - 0.5) * 10,
                  vy: Math.sin(sAng) * sSpd - 8 + (Math.random() - 0.5) * 10,
                  age: 0,
                  maxAge: isHeavyBlast ? 1.35 : 0.62,
                  size: isHeavyBlast ? 1.35 : 0.88,
                  kind: 'SMOKE_WISP',
                });
              }
            }
          }

          // Acoustic gunshot ripple if fired from Fog of War by loud weapon
          if (
            sq.faction === 'HOSTILE' &&
            !isPointVisibleToFriendly(state, sol.x, sol.y) &&
            (projKind === 'SNIPER' ||
              projKind === 'ROCKET' ||
              projKind === 'JAVELIN' ||
              projKind === 'HELLFIRE' ||
              projKind === 'MLRS_ROCKET' ||
              projKind === 'TANK_SHELL' ||
              projKind === 'HOWITZER_155' ||
              ((projKind === 'TRACER_MG' || projKind === 'AUTOCANNON' || projKind === 'CHAINGUN' || projKind === 'SHOTGUN') && Math.random() < 0.22))
          ) {
            state.acoustics.push({
              id: `aco_${state.nextEntityId++}`,
              x: sol.x,
              y: sol.y,
              age: 0,
              maxAge: 0.9,
              maxRadius:
                projKind === 'TANK_SHELL' || projKind === 'MLRS_ROCKET' || projKind === 'HOWITZER_155'
                  ? 98
                  : projKind === 'ROCKET' || projKind === 'JAVELIN' || projKind === 'HELLFIRE'
                  ? 68
                  : 48,
            });
          }

          if (sq.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, sol.x, sol.y)) {
            if (projKind === 'HOWITZER_155') tacticalAudio.playHowitzer();
            else if (projKind === 'TANK_SHELL') tacticalAudio.playTankCannon();
            else if (projKind === 'AUTOCANNON' || projKind === 'CHAINGUN') tacticalAudio.playAutocannon();
            else if (projKind === 'GRENADE_40MM') tacticalAudio.playGrenadeLauncher();
            else if (projKind === 'TRACER_MG') tacticalAudio.playHmg();
            else if (projKind === 'SNIPER') tacticalAudio.playSniper();
            else if (projKind === 'SHOTGUN') tacticalAudio.playShotgun();
            else if (projKind === 'JAVELIN') tacticalAudio.playJavelin();
            else if (projKind === 'HELLFIRE') tacticalAudio.playHellfire();
            else if (projKind === 'ROCKET' || projKind === 'MLRS_ROCKET') tacticalAudio.playRocket();
            else if (projKind === 'BULLET') tacticalAudio.playRifle();
          }

          if (sq.magAmmo <= 0) {
            if (sq.reserveMags > 0) {
              sq.reserveMags -= 1;
              sq.reloadTimer = def.reloadTime;
              if (sq.faction === 'FRIENDLY') {
                tacticalAudio.playReload();
              }
            } else if (sq.faction === 'FRIENDLY') {
              addCallout(state, sq.x, sq.y, 'OUT OF AMMO', 'RED');
            }
          }
        }
      }
    }
  }

  // Remove wiped squads
  state.squads = state.squads.filter((s) => s.soldiers.length > 0);

  // 6. Step Projectiles
  const survivingProjectiles: Projectile[] = [];
  for (const p of state.projectiles) {
    const step = p.speed * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.progress += step;

    // Continuous smoke contrail puffs & exhaust sparks behind rocket/missile/artillery ordnance
    const isRocketOrd =
      p.kind === 'JAVELIN' || p.kind === 'HELLFIRE' || p.kind === 'MLRS_ROCKET' || p.kind === 'ROCKET';
    const isArtilleryTrail = p.kind === 'HOWITZER_155' || p.kind === 'MORTAR_HE';
    if (
      (isRocketOrd || isArtilleryTrail) &&
      Math.random() < dt * (isRocketOrd ? 38 : 16) &&
      (p.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, p.x, p.y))
    ) {
      const tArcTrail = Math.min(1, p.progress / p.totalDist);
      const arcH =
        p.kind === 'JAVELIN'
          ? 84
          : p.kind === 'MLRS_ROCKET'
          ? 74
          : p.kind === 'HOWITZER_155'
          ? 68
          : p.kind === 'MORTAR_HE'
          ? 46
          : 0;
      const trailY = p.y - Math.sin(tArcTrail * Math.PI) * arcH;
      const nx = p.vx / p.speed;
      const ny = p.vy / p.speed;
      state.impacts.push({
        id: `imp_${state.nextEntityId++}`,
        x: p.x - nx * 7 + (Math.random() - 0.5) * 3,
        y: trailY - ny * 7 + (Math.random() - 0.5) * 3,
        vx: -nx * 14 + (Math.random() - 0.5) * 9,
        vy: -ny * 14 - 7 + (Math.random() - 0.5) * 9,
        age: 0,
        maxAge: isRocketOrd ? 0.62 : 0.34,
        size: p.kind === 'MLRS_ROCKET' ? 1.15 : isRocketOrd ? 0.9 : 0.55,
        kind: 'SMOKE_WISP',
      });
      if (isRocketOrd && Math.random() < 0.45) {
        state.impacts.push({
          id: `imp_${state.nextEntityId++}`,
          x: p.x - nx * 9,
          y: trailY - ny * 9,
          vx: -nx * 38 + (Math.random() - 0.5) * 18,
          vy: -ny * 38 + (Math.random() - 0.5) * 18,
          age: 0,
          maxAge: 0.16,
          size: 0.85,
          kind: 'SPARK',
        });
      }
    }

    // Ballistic collision with solid intact buildings mid-flight for direct-fire ground rounds
    const isArcingOrHigh =
      p.kind === 'MORTAR_HE' ||
      p.kind === 'HOWITZER_155' ||
      p.kind === 'MLRS_ROCKET' ||
      p.kind === 'GRENADE_40MM' ||
      p.kind === 'FRAG' ||
      p.kind === 'CHAINGUN' ||
      p.kind === 'CRAM_20MM' ||
      p.kind === 'JAVELIN' ||
      p.kind === 'HELLFIRE';
    if (!isArcingOrHigh && p.progress > 24) {
      let stoppedByBuilding = false;
      for (const b of state.buildings) {
        if (b.hp <= 0) continue;
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
          const shooterInside = p.startX >= b.x && p.startX <= b.x + b.w && p.startY >= b.y && p.startY <= b.y + b.h;
          const targetInside = p.targetX >= b.x && p.targetX <= b.x + b.w && p.targetY >= b.y && p.targetY <= b.y + b.h;
          if (!shooterInside && !targetInside) {
            if (b.faction !== p.faction && b.faction !== 'NEUTRAL') {
              b.hp = Math.max(0, b.hp - p.damage * p.armorPen * 0.7);
            }
            if (isPointVisibleToFriendly(state, p.x, p.y)) {
              for (let si = 0; si < 2; si++) {
                state.impacts.push({
                  id: `imp_${state.nextEntityId++}`,
                  x: p.x,
                  y: p.y,
                  vx: (Math.random() - 0.5) * 65,
                  vy: (Math.random() - 0.5) * 65,
                  age: 0,
                  maxAge: 0.24,
                  kind: 'SPARK',
                });
              }
            }
            stoppedByBuilding = true;
            break;
          }
        }
      }
      if (stoppedByBuilding) continue;
    }

    if (p.progress >= p.totalDist) {
      const impactWater = isPointInWaterAndBridge(state, p.targetX, p.targetY);
      const inDeepWater = impactWater.inWater && !impactWater.onBridge;
      if (p.splashRadius > 0) {
        state.explosions.push({
          id: `exp_${state.nextEntityId++}`,
          x: p.targetX,
          y: p.targetY,
          radius: p.splashRadius,
          age: 0,
          maxAge: 0.65,
          kind: p.kind === 'FRAG' || p.kind === 'GRENADE_40MM' ? 'FRAG' : 'HE',
        });
        if (!inDeepWater) {
          pushDecal(state, {
            id: `dec_${state.nextEntityId++}`,
            x: p.targetX,
            y: p.targetY,
            radius: Math.min(28, p.splashRadius * 0.42),
            kind: 'CRATER',
          });
        }

        if (isPointVisibleToFriendly(state, p.targetX, p.targetY)) {
          const burstCount = p.splashRadius >= 50 ? 13 : 9;
          for (let di = 0; di < burstCount; di++) {
            const da = Math.random() * Math.PI * 2;
            const dv = 48 + Math.random() * (p.splashRadius >= 50 ? 95 : 70);
            state.impacts.push({
              id: `imp_${state.nextEntityId++}`,
              x: p.targetX,
              y: p.targetY,
              vx: Math.cos(da) * dv,
              vy: Math.sin(da) * dv,
              age: 0,
              maxAge: inDeepWater ? 0.68 : 0.45 + Math.random() * 0.22,
              size: 0.8 + Math.random() * 0.75,
              rot: Math.random() * Math.PI * 2,
              kind: inDeepWater ? 'WATER_SPLASH' : di % 3 === 0 ? 'SPARK' : di % 4 === 1 ? 'DUST' : 'DEBRIS',
            });
          }
          if (!inDeepWater) {
            for (let si = 0; si < 2; si++) {
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: p.targetX + (Math.random() - 0.5) * 10,
                y: p.targetY + (Math.random() - 0.5) * 10,
                vx: (Math.random() - 0.5) * 18,
                vy: -12 - Math.random() * 10,
                age: 0,
                maxAge: 0.92 + si * 0.2,
                size: 1.2 + si * 0.35,
                kind: 'SMOKE_WISP',
              });
            }
          }
        }

        if (p.faction === 'FRIENDLY' || isPointVisibleToFriendly(state, p.targetX, p.targetY)) {
          if (p.splashRadius >= 24) tacticalAudio.playExplosion();
        }
        for (const sq of state.squads) {
          if (sq.faction === p.faction || sq.soldiers.length === 0) continue;
          const sqDef = UNIT_DEFS[sq.type];
          // Ground indirect splash does not hit airborne helicopters unless direct-aimed AA/autocannon/rocket
          if (
            sqDef.isAircraft &&
            (p.kind === 'MORTAR_HE' ||
              p.kind === 'HOWITZER_155' ||
              p.kind === 'MLRS_ROCKET' ||
              p.kind === 'FRAG' ||
              p.kind === 'GRENADE_40MM' ||
              p.kind === 'JAVELIN' ||
              p.kind === 'HELLFIRE')
          ) {
            continue;
          }
          const d = dist(p.targetX, p.targetY, sq.x, sq.y);
          if (d <= p.splashRadius + 16) {
            const falloff = 1 - (d / (p.splashRadius + 24)) * 0.45;
            applyDamageToSquad(
              state,
              sq,
              p.startX,
              p.startY,
              p.damage * falloff,
              p.suppression * falloff,
              p.armorPen,
              !sqDef.isAircraft,
              p.shooterSquadId
            );
          }
        }
        for (const b of state.buildings) {
          if (b.faction !== p.faction && b.faction !== 'NEUTRAL' && b.hp > 0) {
            const bx = b.x + b.w / 2;
            const by = b.y + b.h / 2;
            if (dist(p.targetX, p.targetY, bx, by) <= p.splashRadius + b.w * 0.45) {
              b.hp = Math.max(0, b.hp - p.damage * 0.9);
            }
          }
        }
      } else {
        // Direct fire impact
        let hitSquad: Squad | undefined;
        if (p.targetSquadId) {
          const candidate = state.squads.find((s) => s.id === p.targetSquadId && s.soldiers.length > 0);
          if (candidate && dist(p.targetX, p.targetY, candidate.x, candidate.y) < 34) {
            hitSquad = candidate;
          }
        }
        if (!hitSquad) {
          hitSquad = state.squads.find(
            (s) => s.faction !== p.faction && s.soldiers.length > 0 && dist(p.targetX, p.targetY, s.x, s.y) < 26
          );
        }
        if (hitSquad) {
          applyDamageToSquad(state, hitSquad, p.startX, p.startY, p.damage, p.suppression, p.armorPen, false, p.shooterSquadId);
        } else {
          // Suppressive zone grazing suppression around impact point
          for (const sq of state.squads) {
            if (sq.faction === p.faction || sq.soldiers.length === 0 || UNIT_DEFS[sq.type].isVehicle) continue;
            if (dist(p.targetX, p.targetY, sq.x, sq.y) <= 52) {
              const cov = COVER_MODIFIERS[sq.coverLevel];
              sq.suppression = clamp(sq.suppression + p.suppression * 0.75 * cov.suppressionMult, 0, 100);
              sq.lastHitTime = state.stats.elapsedSeconds;
            }
          }
          // Check building hit or kick up ground dust / water splash puff
          let hitBuilding = false;
          for (const b of state.buildings) {
            if (b.faction !== p.faction && b.faction !== 'NEUTRAL' && b.hp > 0) {
              if (p.targetX >= b.x && p.targetX <= b.x + b.w && p.targetY >= b.y && p.targetY <= b.y + b.h) {
                b.hp = Math.max(0, b.hp - p.damage * p.armorPen);
                hitBuilding = true;
                break;
              }
            }
          }
          if (isPointVisibleToFriendly(state, p.targetX, p.targetY)) {
            for (let i = 0; i < 2; i++) {
              const a = Math.random() * Math.PI * 2;
              state.impacts.push({
                id: `imp_${state.nextEntityId++}`,
                x: p.targetX,
                y: p.targetY,
                vx: Math.cos(a) * 22,
                vy: Math.sin(a) * 22,
                age: 0,
                maxAge: inDeepWater ? 0.45 : 0.3,
                kind: hitBuilding ? 'SPARK' : inDeepWater ? 'WATER_SPLASH' : 'DUST',
              });
            }
          }
        }
      }
    } else {
      survivingProjectiles.push(p);
    }
  }
  state.projectiles = survivingProjectiles;

  // Handle destroyed buildings (eject any garrisoned units)
  for (const b of state.buildings) {
    if (b.hp <= 0 && b.garrisonedSquadIds.length > 0) {
      for (const sqId of [...b.garrisonedSquadIds]) {
        const sq = state.squads.find((s) => s.id === sqId);
        if (sq) ejectSquadFromBuilding(state, sq);
      }
    }
  }

  // 7. AI & Fog of War
  updateEnemyAI(state, dt);
  updateFogOfWar(state);

  // 8. Check Win / Loss Conditions
  const friendlyFob = state.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase);
  const hostileFob = state.buildings.find((b) => b.faction === 'HOSTILE' && b.isCommandBase);
  const friendlyAlive = state.squads.some((s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0);

  if (friendlyFob && friendlyFob.hp <= 0) {
    state.outcome = 'DEFEAT';
    state.outcomeReason = 'Friendly Forward Operating Base was destroyed.';
    return;
  }
  if (!friendlyAlive && state.friendlyManpower < UNIT_DEFS.RIFLE.manpowerCost) {
    state.outcome = 'DEFEAT';
    state.outcomeReason = 'All friendly infantry forces were neutralized with insufficient manpower to reinforce.';
    return;
  }

  const objectiveSectors = state.sectors.filter((s) => s.isObjective);
  const allObjectivesFriendly =
    objectiveSectors.length > 0 && objectiveSectors.every((s) => s.owner === 'FRIENDLY');
  const allSectorsFriendly = state.sectors.every((s) => s.owner === 'FRIENDLY');
  const hostileFobDestroyed = hostileFob ? hostileFob.hp <= 0 : false;

  if (hostileFobDestroyed) {
    state.outcome = 'VICTORY';
    state.outcomeReason = 'Enemy Forward Operating Base neutralized — hostile sector command collapsed.';
    return;
  }

  if (state.winCondition === 'CAPTURE_ALL_OBJECTIVES' && allObjectivesFriendly) {
    state.outcome = 'VICTORY';
    state.outcomeReason = 'All primary tactical objectives captured and secured.';
    return;
  }

  if (state.winCondition === 'HOLD_AND_DESTROY_FOB' && (allObjectivesFriendly || allSectorsFriendly)) {
    state.outcome = 'VICTORY';
    state.outcomeReason = 'All primary highway sectors secured under friendly tactical control.';
    return;
  }
}
