export type GameScreen = 'TITLE_MENU' | 'BRIEFING' | 'PLAYING' | 'AFTER_ACTION';

export type Faction = 'FRIENDLY' | 'HOSTILE';

export type UnitType =
  | 'RIFLE'
  | 'GRENADIER'
  | 'BREACHER'
  | 'HMG'
  | 'MARKSMAN'
  | 'ANTI_ARMOR'
  | 'ATGM_TEAM'
  | 'MORTAR'
  | 'MEDIC'
  | 'ENGINEER'
  | 'BUILDER'
  | 'SPEC_OPS'
  | 'LIGHT_VEHICLE'
  | 'AMPHIB_APC'
  | 'STRYKER'
  | 'AA_TANK'
  | 'IFV'
  | 'TANK'
  | 'SPG'
  | 'MLRS'
  | 'HELI'
  | 'REAPER';

export type CoverLevel = 'NONE' | 'LIGHT' | 'HEAVY';

export type SuppressionState = 'CLEAR' | 'SUPPRESSED' | 'PINNED';

export type SquadOrderType =
  | 'IDLE'
  | 'MOVE'
  | 'ATTACK_MOVE'
  | 'SUPPRESS_ZONE'
  | 'GARRISON'
  | 'RETREAT'
  | 'CONSTRUCT';

export type SoldierRole = 'LEADER' | 'SAW_GUNNER' | 'RIFLEMAN' | 'SPECIALIST' | 'VEHICLE';

export type AbilityId = 'SMOKE' | 'FRAG' | 'BARRAGE' | 'UAV_RECON' | 'RALLY';

export type BuildableKind =
  | 'BUNKER'
  | 'MOTOR_POOL'
  | 'RADAR_TOWER'
  | 'AA_EMPLACEMENT'
  | 'FIELD_HOSPITAL'
  | 'SUPPLY_DEPOT'
  | 'HOWITZER_PIT';

export type BuildingKind =
  | 'RESIDENTIAL'
  | 'COMPOUND'
  | 'WAREHOUSE'
  | 'HANGAR'
  | 'FOB'
  | 'BARRACKS'
  | BuildableKind;

export type AIDifficulty = 'RECRUIT' | 'VETERAN' | 'COMMANDER';

export type MapTheme = 'URBAN' | 'ARID' | 'TEMPERATE';

export type FlagLayout =
  | 'HORIZONTAL_BICOLOR'
  | 'VERTICAL_TRICOLOR'
  | 'HORIZONTAL_TRICOLOR'
  | 'NORDIC_CROSS'
  | 'CANTON'
  | 'DIAGONAL'
  | 'CHEVRON';

export type FlagEmblem =
  | 'NONE'
  | 'STAR'
  | 'EAGLE_WINGS'
  | 'SHIELD'
  | 'CROSSHAIRS'
  | 'SWORDS'
  | 'CHEVRONS'
  | 'LAUREL'
  | 'SUNBURST'
  | 'CRESCENT';

export interface FactionFlagConfig {
  layout: FlagLayout;
  primaryColor: string;
  secondaryColor: string;
  tertiaryColor: string;
  emblem: FlagEmblem;
  emblemColor: string;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface UnitDef {
  type: UnitType;
  category: 'INFANTRY' | 'VEHICLE';
  name: string;
  shortLabel: string;
  role: string;
  description: string;
  manpowerCost: number;
  munitionsCost: number;
  buildTime: number;
  squadSize: number;
  hpPerSoldier: number;
  speed: number;
  sightRange: number;
  attackRange: number;
  minRange?: number;
  fireInterval: number;
  damagePerShot: number;
  suppressionPerShot: number;
  accuracy: number;
  armorPen: number;
  magSize: number;
  reserveMags: number;
  reloadTime: number;
  staminaDrain: number;
  isVehicle?: boolean;
  isAircraft?: boolean;
  isAmphibious?: boolean;
  canBuild?: boolean;
  setupTime?: number;
  canCapture: boolean;
  canGarrison: boolean;
  abilities: AbilityId[];
  hotkey: string;
}

export interface BuildingDef {
  kind: BuildableKind;
  name: string;
  shortLabel: string;
  role: string;
  description: string;
  manpowerCost: number;
  munitionsCost: number;
  buildTime: number;
  w: number;
  h: number;
  maxHp: number;
  garrisonCapacity: number;
  sightRange: number;
  attackRange?: number;
  minRange?: number;
  fireInterval?: number;
  damagePerShot?: number;
  suppressionPerShot?: number;
  armorPen?: number;
  supplyBonus?: number;
  manpowerBonus?: number;
  munitionsBonus?: number;
  healRadius?: number;
  resupplyRadius?: number;
}

export interface AbilityDef {
  id: AbilityId;
  name: string;
  description: string;
  munitionsCost: number;
  cooldown: number;
  range: number;
  radius: number;
  requiresTarget: boolean;
}

export interface Soldier {
  id: string;
  role: SoldierRole;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  facing: number;
  offsetX: number;
  offsetY: number;
  targetOffsetX: number;
  targetOffsetY: number;
  fireCooldown: number;
  muzzleFlashTimer: number;
  flinchTimer: number;
  actionTimer: number;
  stanceBlend: number; // 0 standing .. 1 prone/crouch
  coverLevel: CoverLevel;
  bleeding: boolean;
}

export interface Squad {
  id: string;
  callsign: string;
  faction: Faction;
  type: UnitType;
  x: number;
  y: number;
  facing: number;
  turretFacing: number;
  order: SquadOrderType;
  targetPos: Vec2 | null;
  suppressTarget: Vec2 | null;
  waypoints: Vec2[];
  targetEnemyId: string | null;
  targetBuildId?: string | null;
  garrisonBuildingId: string | null;
  soldiers: Soldier[];
  morale: number;
  suppression: number;
  stamina: number;
  magAmmo: number;
  maxMagAmmo: number;
  reserveMags: number;
  maxReserveMags: number;
  resupplying: boolean;
  reloadTimer: number;
  coverLevel: CoverLevel;
  coverAngle: number | null;
  flankedTimer: number;
  setupProgress: number;
  isSetup: boolean;
  isBroken: boolean;
  isHealing: boolean;
  stance: 'STANDARD' | 'HOLD_FIRE';
  posture: 'MOBILE' | 'PRONE';
  abilityCooldowns: Partial<Record<AbilityId, number>>;
  controlGroup?: number;
  lastHitTime: number;
  recoilTimer: number;
  trackPhase: number;
  trackDist?: number;
  currentSpeed: number;
  pitchTilt: number;
  rollTilt?: number;
  kills: number;
  veterancy: number;
}

export interface CoverNode {
  id: string;
  x: number;
  y: number;
  radius: number;
  angle: number; // Direction the cover faces (protects from this direction +/- 65 deg)
  level: 'LIGHT' | 'HEAVY';
  kind: 'SANDBAG' | 'WALL' | 'CRATER' | 'FOLIAGE' | 'BARRIER';
}

export interface Building {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  kind: BuildingKind;
  faction: Faction | 'NEUTRAL';
  garrisonCapacity: number;
  garrisonedSquadIds: string[];
  buildQueue: ProductionItem[];
  rallyPoint: Vec2 | null;
  isCommandBase?: boolean;
  isConstructing?: boolean;
  buildProgress?: number;
  buildTime?: number;
  turretFacing?: number;
  fireCooldown?: number;
  muzzleFlashTimer?: number;
}

export interface ProductionItem {
  id: string;
  unitType: UnitType;
  remainingTime: number;
  totalTime: number;
}

export interface CaptureSector {
  id: string;
  name: string;
  code: string;
  x: number;
  y: number;
  radius: number;
  owner: Faction | 'NEUTRAL';
  captureProgress: number; // -100 HOSTILE to +100 FRIENDLY
  manpowerRate: number;
  munitionsRate: number;
  isObjective?: boolean;
}

export interface Projectile {
  id: string;
  faction: Faction;
  kind:
    | 'BULLET'
    | 'SHOTGUN'
    | 'TRACER_MG'
    | 'SNIPER'
    | 'ROCKET'
    | 'JAVELIN'
    | 'HELLFIRE'
    | 'TANK_SHELL'
    | 'AUTOCANNON'
    | 'CHAINGUN'
    | 'CRAM_20MM'
    | 'HOWITZER_155'
    | 'GRENADE_40MM'
    | 'MLRS_ROCKET'
    | 'MORTAR_HE'
    | 'MORTAR_SMOKE'
    | 'FRAG';
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  speed: number;
  progress: number;
  totalDist: number;
  damage: number;
  suppression: number;
  armorPen: number;
  splashRadius: number;
  targetSquadId?: string;
  shooterSquadId?: string;
}

export interface SmokeCloud {
  id: string;
  x: number;
  y: number;
  radius: number;
  remainingTime: number;
  maxTime: number;
}

export interface ExplosionFx {
  id: string;
  x: number;
  y: number;
  radius: number;
  age: number;
  maxAge: number;
  kind: 'HE' | 'FRAG' | 'SMOKE_POP' | 'VEHICLE';
}

export interface FloatingCallout {
  id: string;
  x: number;
  y: number;
  text: string;
  tone: 'AMBER' | 'RED' | 'BLUE' | 'GREEN';
  age: number;
  maxAge: number;
}

export interface ReconPing {
  id: string;
  x: number;
  y: number;
  radius: number;
  remainingTime: number;
  maxTime: number;
  kind: 'UAV' | 'ALERT';
}

export interface FallenCasualty {
  id: string;
  x: number;
  y: number;
  rotation: number;
  faction: Faction;
  isVehicle?: boolean;
}

export interface GroundDecal {
  id: string;
  x: number;
  y: number;
  radius: number;
  rotation?: number;
  kind: 'CRATER' | 'SCORCH' | 'TRACK';
}

export interface ImpactFx {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size?: number;
  rot?: number;
  kind: 'DUST' | 'SPARK' | 'BLOOD' | 'SMOKE_WISP' | 'CASING' | 'DEBRIS' | 'WATER_SPLASH';
}

export interface AcousticBlip {
  id: string;
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

export interface MapProp {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  kind: 'CAR' | 'TRUCK' | 'FUEL_TANK' | 'CONTAINER' | 'ROCK';
  color?: string;
}

export interface Waterway {
  points: Vec2[];
  width: number;
}

export interface BridgeCrossing {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  kind: 'CONCRETE' | 'STEEL_TRUSS' | 'FORD';
}

export interface AirfieldRunway {
  x: number;
  y: number;
  length: number;
  width: number;
  rotation: number;
}

export interface MapData {
  id: string;
  name: string;
  subtitle: string;
  theme: MapTheme;
  width: number;
  height: number;
  roads: { points: Vec2[]; width: number }[];
  waterways?: Waterway[];
  bridges?: BridgeCrossing[];
  runways?: AirfieldRunway[];
  buildings: Building[];
  coverNodes: CoverNode[];
  sectors: CaptureSector[];
  foliageZones: { x: number; y: number; radius: number }[];
  elevationRidges: { x: number; y: number; rx: number; ry: number; rotation: number }[];
  friendlySpawn: Vec2;
  hostileSpawn: Vec2;
}

export interface ScenarioDef {
  id: string;
  title: string;
  year: string;
  location: string;
  mapId: string;
  imagePath: string;
  summary: string;
  briefingParagraph: string;
  objectives: string[];
  startingManpower: number;
  startingMunitions: number;
  difficulty: AIDifficulty;
  playerStartUnits: { type: UnitType; offsetX: number; offsetY: number }[];
  hostileStartUnits: { type: UnitType; x: number; y: number; garrisonBuildingId?: string }[];
  winCondition: 'CAPTURE_ALL_OBJECTIVES' | 'HOLD_AND_DESTROY_FOB' | 'SURVIVE_AND_CLEAR';
  timeLimitSeconds?: number;
}

export interface SkirmishConfig {
  mapId: string;
  difficulty: AIDifficulty;
  startingResources: 'STANDARD' | 'HIGH';
  startingManpower?: number;
  startingMunitions?: number;
  winCondition?: 'CAPTURE_ALL_OBJECTIVES' | 'HOLD_AND_DESTROY_FOB';
  revealMap?: boolean;
  isRanked?: boolean;
}

export interface GameStats {
  elapsedSeconds: number;
  friendlyCasualties: number;
  hostileCasualties: number;
  flanksExecuted: number;
  sectorsCaptured: number;
  squadsLost: number;
  enemyVehiclesDestroyed: number;
}

export interface BattleState {
  mode: 'SCENARIO' | 'SKIRMISH';
  scenarioId: string | null;
  isRanked?: boolean;
  revealMap?: boolean;
  mapId: string;
  theme: MapTheme;
  width: number;
  height: number;
  difficulty: AIDifficulty;
  winCondition: 'CAPTURE_ALL_OBJECTIVES' | 'HOLD_AND_DESTROY_FOB' | 'SURVIVE_AND_CLEAR';
  timeLimitSeconds?: number;
  playerFlag: FactionFlagConfig;

  // Economy
  friendlyManpower: number;
  friendlyMunitions: number;
  hostileManpower: number;
  hostileMunitions: number;
  supplyCap: number;

  // World
  roads: { points: Vec2[]; width: number }[];
  waterways: Waterway[];
  bridges: BridgeCrossing[];
  runways: AirfieldRunway[];
  foliageZones: { x: number; y: number; radius: number }[];
  elevationRidges: { x: number; y: number; rx: number; ry: number; rotation: number }[];
  buildings: Building[];
  coverNodes: CoverNode[];
  sectors: CaptureSector[];

  // Entities
  squads: Squad[];
  projectiles: Projectile[];
  smokeClouds: SmokeCloud[];
  explosions: ExplosionFx[];
  callouts: FloatingCallout[];
  reconPings: ReconPing[];
  casualties: FallenCasualty[];
  decals: GroundDecal[];
  impacts: ImpactFx[];
  acoustics: AcousticBlip[];
  props: MapProp[];

  // Fog of war grid
  fogCols: number;
  fogRows: number;
  fogCellSize: number;
  fogVisible: Uint8Array; // 0 = unseen, 1 = explored, 2 = visible

  // Selection & UI state
  selectedSquadIds: string[];
  selectedBuildingId: string | null;
  activeAbilityTarget: { squadId: string; abilityId: AbilityId } | null;
  activeBuildTarget: { squadId: string; buildingKind: BuildableKind } | null;
  attackMoveMode: boolean;
  suppressMode: boolean;

  // AI & Timing
  aiDecisionTimer: number;
  aiWaveTimer: number;
  outcome: 'ONGOING' | 'VICTORY' | 'DEFEAT';
  outcomeReason: string;
  stats: GameStats;
  nextEntityId: number;
}

export interface UserSettings {
  masterVolume: number; // 0..1
  defaultGameSpeed: 1 | 2;
  showSectorGrid: boolean;
  showAcousticRipples: boolean;
  touchOneTapOrders: boolean;
}

export interface RankedMatchRecord {
  id: string;
  mapName: string;
  difficulty: AIDifficulty;
  result: 'VICTORY' | 'DEFEAT';
  eloDelta: number;
  durationSec: number;
}

export interface RankedProfile {
  elo: number;
  bestElo: number;
  wins: number;
  losses: number;
  streak: number;
  recentMatches: RankedMatchRecord[];
}

export interface PersistenceData {
  completedScenarios: Record<string, { rating: 'S' | 'A' | 'B'; bestTimeSeconds: number }>;
  skirmishWins: number;
  skirmishLosses: number;
  muted: boolean;
  settings: UserSettings;
  ranked: RankedProfile;
  playerFlag: FactionFlagConfig;
}
