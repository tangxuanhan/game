import {
  AIDifficulty,
  FactionFlagConfig,
  PersistenceData,
  RankedProfile,
  UserSettings,
} from './types';

const STORAGE_KEY = 'frontline_doctrine_save_v1';

export const DEFAULT_FLAG: FactionFlagConfig = {
  layout: 'HORIZONTAL_BICOLOR',
  primaryColor: '#1E3A8A',
  secondaryColor: '#0F172A',
  tertiaryColor: '#F59E0B',
  emblem: 'STAR',
  emblemColor: '#F8FAFC',
};

export const FLAG_PRESETS: { name: string; config: FactionFlagConfig }[] = [
  {
    name: 'Coalition Blue',
    config: { ...DEFAULT_FLAG },
  },
  {
    name: 'Ranger Olive',
    config: {
      layout: 'CHEVRON',
      primaryColor: '#365314',
      secondaryColor: '#1A2E05',
      tertiaryColor: '#D97706',
      emblem: 'EAGLE_WINGS',
      emblemColor: '#FEF3C7',
    },
  },
  {
    name: 'Desert Spear',
    config: {
      layout: 'HORIZONTAL_TRICOLOR',
      primaryColor: '#92400E',
      secondaryColor: '#FDE68A',
      tertiaryColor: '#1C1917',
      emblem: 'SWORDS',
      emblemColor: '#78350F',
    },
  },
  {
    name: 'Nordic Watch',
    config: {
      layout: 'NORDIC_CROSS',
      primaryColor: '#0F172A',
      secondaryColor: '#38BDF8',
      tertiaryColor: '#F8FAFC',
      emblem: 'SHIELD',
      emblemColor: '#F8FAFC',
    },
  },
  {
    name: 'Vanguard Crimson',
    config: {
      layout: 'CANTON',
      primaryColor: '#7F1D1D',
      secondaryColor: '#1F2937',
      tertiaryColor: '#FBBF24',
      emblem: 'LAUREL',
      emblemColor: '#FDE68A',
    },
  },
  {
    name: 'Task Force Recon',
    config: {
      layout: 'DIAGONAL',
      primaryColor: '#111827',
      secondaryColor: '#065F46',
      tertiaryColor: '#10B981',
      emblem: 'CROSSHAIRS',
      emblemColor: '#ECFDF5',
    },
  },
];

export const DEFAULT_SETTINGS: UserSettings = {
  masterVolume: 0.85,
  defaultGameSpeed: 1,
  showSectorGrid: true,
  showAcousticRipples: true,
  touchOneTapOrders: true,
};

export const DEFAULT_RANKED: RankedProfile = {
  elo: 1000,
  bestElo: 1000,
  wins: 0,
  losses: 0,
  streak: 0,
  recentMatches: [],
};

export const DEFAULT_SAVE: PersistenceData = {
  completedScenarios: {},
  skirmishWins: 0,
  skirmishLosses: 0,
  muted: false,
  settings: { ...DEFAULT_SETTINGS },
  ranked: { ...DEFAULT_RANKED },
  playerFlag: { ...DEFAULT_FLAG },
};

export function loadPersistence(): PersistenceData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SAVE,
        settings: { ...DEFAULT_SETTINGS },
        ranked: { ...DEFAULT_RANKED, recentMatches: [] },
        playerFlag: { ...DEFAULT_FLAG },
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistenceData>;
    const settings: UserSettings = {
      masterVolume:
        typeof parsed.settings?.masterVolume === 'number'
          ? Math.max(0, Math.min(1, parsed.settings.masterVolume))
          : DEFAULT_SETTINGS.masterVolume,
      defaultGameSpeed: parsed.settings?.defaultGameSpeed === 2 ? 2 : 1,
      showSectorGrid:
        typeof parsed.settings?.showSectorGrid === 'boolean'
          ? parsed.settings.showSectorGrid
          : DEFAULT_SETTINGS.showSectorGrid,
      showAcousticRipples:
        typeof parsed.settings?.showAcousticRipples === 'boolean'
          ? parsed.settings.showAcousticRipples
          : DEFAULT_SETTINGS.showAcousticRipples,
      touchOneTapOrders:
        typeof parsed.settings?.touchOneTapOrders === 'boolean'
          ? parsed.settings.touchOneTapOrders
          : DEFAULT_SETTINGS.touchOneTapOrders,
    };

    const ranked: RankedProfile = {
      elo: typeof parsed.ranked?.elo === 'number' ? parsed.ranked.elo : DEFAULT_RANKED.elo,
      bestElo: typeof parsed.ranked?.bestElo === 'number' ? parsed.ranked.bestElo : DEFAULT_RANKED.bestElo,
      wins: typeof parsed.ranked?.wins === 'number' ? parsed.ranked.wins : 0,
      losses: typeof parsed.ranked?.losses === 'number' ? parsed.ranked.losses : 0,
      streak: typeof parsed.ranked?.streak === 'number' ? parsed.ranked.streak : 0,
      recentMatches: Array.isArray(parsed.ranked?.recentMatches)
        ? parsed.ranked.recentMatches.slice(0, 8)
        : [],
    };

    const pf = parsed.playerFlag;
    const playerFlag: FactionFlagConfig = {
      layout: pf?.layout ?? DEFAULT_FLAG.layout,
      primaryColor: typeof pf?.primaryColor === 'string' ? pf.primaryColor : DEFAULT_FLAG.primaryColor,
      secondaryColor: typeof pf?.secondaryColor === 'string' ? pf.secondaryColor : DEFAULT_FLAG.secondaryColor,
      tertiaryColor: typeof pf?.tertiaryColor === 'string' ? pf.tertiaryColor : DEFAULT_FLAG.tertiaryColor,
      emblem: pf?.emblem ?? DEFAULT_FLAG.emblem,
      emblemColor: typeof pf?.emblemColor === 'string' ? pf.emblemColor : DEFAULT_FLAG.emblemColor,
    };

    return {
      completedScenarios: parsed.completedScenarios ?? {},
      skirmishWins: typeof parsed.skirmishWins === 'number' ? parsed.skirmishWins : 0,
      skirmishLosses: typeof parsed.skirmishLosses === 'number' ? parsed.skirmishLosses : 0,
      muted: Boolean(parsed.muted),
      settings,
      ranked,
      playerFlag,
    };
  } catch {
    return {
      ...DEFAULT_SAVE,
      settings: { ...DEFAULT_SETTINGS },
      ranked: { ...DEFAULT_RANKED, recentMatches: [] },
      playerFlag: { ...DEFAULT_FLAG },
    };
  }
}

export function savePersistence(data: PersistenceData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

export function resetPersistence(): PersistenceData {
  const fresh: PersistenceData = {
    completedScenarios: {},
    skirmishWins: 0,
    skirmishLosses: 0,
    muted: false,
    settings: { ...DEFAULT_SETTINGS },
    ranked: { ...DEFAULT_RANKED, recentMatches: [] },
    playerFlag: { ...DEFAULT_FLAG },
  };
  savePersistence(fresh);
  return fresh;
}

export interface RankTierInfo {
  title: string;
  division: string;
  nextThreshold: number | null;
  aiDifficulty: AIDifficulty;
  accentColor: string;
}

export function getRankTier(elo: number): RankTierInfo {
  if (elo >= 1650) {
    return {
      title: 'Brigadier General',
      division: 'Division I',
      nextThreshold: null,
      aiDifficulty: 'COMMANDER',
      accentColor: '#F59E0B',
    };
  }
  if (elo >= 1450) {
    return {
      title: 'Colonel',
      division: 'Division II',
      nextThreshold: 1650,
      aiDifficulty: 'COMMANDER',
      accentColor: '#F59E0B',
    };
  }
  if (elo >= 1300) {
    return {
      title: 'Major',
      division: 'Division III',
      nextThreshold: 1450,
      aiDifficulty: 'COMMANDER',
      accentColor: '#34D399',
    };
  }
  if (elo >= 1150) {
    return {
      title: 'Captain',
      division: 'Division IV',
      nextThreshold: 1300,
      aiDifficulty: 'VETERAN',
      accentColor: '#34D399',
    };
  }
  if (elo >= 1000) {
    return {
      title: 'Lieutenant',
      division: 'Division V',
      nextThreshold: 1150,
      aiDifficulty: 'VETERAN',
      accentColor: '#60A5FA',
    };
  }
  if (elo >= 880) {
    return {
      title: 'Sergeant',
      division: 'Division VI',
      nextThreshold: 1000,
      aiDifficulty: 'RECRUIT',
      accentColor: '#60A5FA',
    };
  }
  return {
    title: 'Corporal',
    division: 'Division VII',
    nextThreshold: 880,
    aiDifficulty: 'RECRUIT',
    accentColor: '#94A3B8',
  };
}

export function computeRankedDelta(
  elo: number,
  difficulty: AIDifficulty,
  outcome: 'VICTORY' | 'DEFEAT',
  elapsedSeconds: number
): number {
  const diffBase = difficulty === 'COMMANDER' ? 32 : difficulty === 'VETERAN' ? 24 : 18;
  if (outcome === 'VICTORY') {
    const speedBonus = elapsedSeconds < 420 ? 6 : 0;
    const rankScale = elo > 1500 ? 0.75 : 1;
    return Math.max(10, Math.round((diffBase + speedBonus) * rankScale));
  }
  const lossPenalty = difficulty === 'COMMANDER' ? 14 : difficulty === 'VETERAN' ? 18 : 22;
  return -Math.min(elo - 600, lossPenalty);
}
