import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  ChevronRight,
  Crosshair,
  Flag,
  Info,
  Play,
  RotateCcw,
  Settings,
  Shield,
  Sliders,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BUILDING_DEFS, BUILDING_ORDER, UNIT_DEFS, UNIT_ORDER } from '../game/constants';
import { MAPS, SCENARIOS } from '../game/maps';
import { getRankTier } from '../game/storage';
import {
  AIDifficulty,
  FactionFlagConfig,
  PersistenceData,
  SkirmishConfig,
  UserSettings,
} from '../game/types';
import { FactionFlagSvg, FlagDesignerModal } from './FlagDesignerModal';

type MenuPage = 'MAIN_MENU' | 'START' | 'OPTIONS' | 'HOW_TO_PLAY' | 'ABOUT';
type PlayModeTab = 'CONQUEST' | 'RANKED' | 'CUSTOM';

interface TitleScreenProps {
  persistence: PersistenceData;
  onSelectScenario: (scenarioId: string) => void;
  onStartSkirmish: (config: SkirmishConfig) => void;
  onUpdateSettings: (partial: Partial<UserSettings>) => void;
  onUpdateFlag: (flag: FactionFlagConfig) => void;
  onToggleMute: () => void;
  onResetProgress: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  persistence,
  onSelectScenario,
  onStartSkirmish,
  onUpdateSettings,
  onUpdateFlag,
  onToggleMute,
  onResetProgress,
}) => {
  const [page, setPage] = useState<MenuPage>('MAIN_MENU');
  const [playTab, setPlayTab] = useState<PlayModeTab>('CONQUEST');
  const [flagStudioOpen, setFlagStudioOpen] = useState(false);

  // Custom Mode parameters
  const mapList = useMemo(() => Object.values(MAPS), []);
  const [customMapId, setCustomMapId] = useState<string>('URBAN_CROSSROADS');
  const [customDifficulty, setCustomDifficulty] = useState<AIDifficulty>('VETERAN');
  const [customManpower, setCustomManpower] = useState<number>(480);
  const [customMunitions, setCustomMunitions] = useState<number>(150);
  const [customWinCondition, setCustomWinCondition] = useState<
    'CAPTURE_ALL_OBJECTIVES' | 'HOLD_AND_DESTROY_FOB'
  >('HOLD_AND_DESTROY_FOB');
  const [customRevealMap, setCustomRevealMap] = useState<boolean>(false);

  // Confirm reset inline
  const [confirmReset, setConfirmReset] = useState(false);

  // Ranked progression
  const rankTier = getRankTier(persistence.ranked.elo);
  const totalRankedGames = persistence.ranked.wins + persistence.ranked.losses;
  const rankedMap = mapList[totalRankedGames % mapList.length];
  const rankedWinRate =
    totalRankedGames > 0
      ? Math.round((persistence.ranked.wins / totalRankedGames) * 100)
      : 0;
  const clearedOps = Object.keys(persistence.completedScenarios).length;

  const SubpageHeader: React.FC<{ title: string; subtitle?: string; rightSlot?: React.ReactNode }> = ({
    title,
    subtitle,
    rightSlot,
  }) => (
    <header className="border-b border-white/10 bg-[#141A18]/95 backdrop-blur-sm sticky top-0 z-30">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 min-h-[64px] py-2.5 flex flex-wrap items-center justify-between gap-3 sm:gap-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <button
            type="button"
            onClick={() => setPage('MAIN_MENU')}
            className="min-h-[42px] px-3.5 py-2 bg-[#1D2623] hover:bg-[#27332F] border border-white/15 rounded-md flex items-center gap-2 text-xs sm:text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#60A5FA]" />
            <span>Main Menu</span>
          </button>

          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="hidden sm:block text-xs text-[#94A3B8] truncate">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {rightSlot}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={persistence.muted ? 'Unmute audio' : 'Mute audio'}
            className="min-w-[42px] min-h-[42px] px-3 bg-[#1D2623] hover:bg-[#27332F] border border-white/10 rounded-md flex items-center justify-center gap-1.5 text-xs text-[#CBD5E1] transition-colors cursor-pointer"
          >
            {persistence.muted ? (
              <VolumeX className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <Volume2 className="w-4 h-4 text-[#10B981]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );

  // ============================================================================
  // PAGE 0: DEDICATED MAIN MENU LANDING PAGE
  // ============================================================================
  if (page === 'MAIN_MENU') {
    const menuButtons: {
      id: Exclude<MenuPage, 'MAIN_MENU'>;
      label: string;
      desc: string;
      icon: React.ReactNode;
      primary?: boolean;
    }[] = [
      {
        id: 'START',
        label: 'Start',
        desc: 'Conquest campaigns, Ranked ELO ladder & Custom battles',
        icon: <Play className="w-5 h-5" />,
        primary: true,
      },
      {
        id: 'OPTIONS',
        label: 'Options',
        desc: 'Audio mix, battle speed, MGRS grid & touch controls',
        icon: <Settings className="w-5 h-5" />,
      },
      {
        id: 'HOW_TO_PLAY',
        label: 'How to Play',
        desc: 'Cover, suppression mechanics, controls & unit roster',
        icon: <BookOpen className="w-5 h-5" />,
      },
      {
        id: 'ABOUT',
        label: 'About',
        desc: 'Simulation doctrine, features & multi-device support',
        icon: <Info className="w-5 h-5" />,
      },
    ];

    return (
      <div className="min-h-screen bg-[#111615] text-[#E6ECEA] relative flex flex-col overflow-hidden">
        {/* Atmospheric Battlefield Backdrop */}
        <img
          src="/src/assets/images/title_command_backdrop_1797400981263.jpg"
          alt="Modern tactical operations command map"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0D1211]/95 via-[#111615]/82 to-[#0D1211]/92" />

        {/* Quiet Top Utility Bar */}
        <header className="relative z-10 max-w-6xl w-full mx-auto px-5 sm:px-8 pt-5 sm:pt-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm font-medium text-[#CBD5E1]">
            <Crosshair className="w-4 h-4 text-[#3B82F6]" />
            <span>Modern Tactical Warfare</span>
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            className="min-h-[42px] px-3.5 py-2 bg-[#181F1D]/90 hover:bg-[#222B28] border border-white/10 rounded-md flex items-center gap-2 text-xs font-medium text-[#CBD5E1] transition-colors cursor-pointer"
          >
            {persistence.muted ? (
              <>
                <VolumeX className="w-4 h-4 text-[#94A3B8]" />
                <span>Muted</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-[#10B981]" />
                <span>Audio {Math.round(persistence.settings.masterVolume * 100)}%</span>
              </>
            )}
          </button>
        </header>

        {/* Centered Responsive Main Menu Layout */}
        <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 py-8 sm:py-12 flex flex-col justify-center">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            {/* Brand Title & Career Summary */}
            <div className="lg:col-span-6 space-y-6">
              <div className="space-y-3">
                <h1
                  className="font-display text-5xl sm:text-6xl lg:text-7xl font-bold tracking-tight text-white leading-[0.98]"
                  style={{ textWrap: 'balance' }}
                >
                  Frontline Doctrine
                </h1>
                <p className="text-sm sm:text-base text-[#CBD5E1] leading-relaxed max-w-xl">
                  Command rifle squads, heavy weapons teams, armored MRAPs, and main battle tanks across realistic 2D battlefields where cover, suppression, and flanking decide every engagement.
                </p>
              </div>

              {/* Unboxed Clean Career Summary */}
              <div className="pt-4 border-t border-white/10 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs sm:text-sm font-mono-tabular text-[#94A3B8]">
                <div>
                  <span className="text-white font-semibold">{rankTier.title}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{persistence.ranked.elo} ELO</span>
                </div>
                <div>
                  <span>Conquest {clearedOps}/{SCENARIOS.length}</span>
                </div>
                <div>
                  <span>Ranked {persistence.ranked.wins}W / {persistence.ranked.losses}L</span>
                </div>
              </div>

              {/* Command Base Flag Customizer Trigger */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setFlagStudioOpen(true)}
                  className="min-h-[52px] px-4 py-2.5 bg-[#181F1D]/90 hover:bg-[#222B28] border border-white/15 hover:border-[#60A5FA]/60 rounded-md inline-flex items-center gap-3.5 transition-colors cursor-pointer group"
                >
                  <FactionFlagSvg flag={persistence.playerFlag} className="w-12 h-7" />
                  <div className="text-left">
                    <div className="text-xs sm:text-sm font-semibold text-white flex items-center gap-1.5">
                      <Flag className="w-3.5 h-3.5 text-[#60A5FA]" />
                      <span>Customize Base Flag</span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Flies above your FOB &amp; captured sectors
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* Dedicated Main Menu Buttons Column */}
            <nav aria-label="Main menu" className="lg:col-span-6 w-full max-w-xl lg:ml-auto space-y-3">
              {menuButtons.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setPage(btn.id)}
                  className={`w-full min-h-[68px] sm:min-h-[74px] px-5 py-4 rounded-md border text-left flex items-center justify-between gap-4 transition-all cursor-pointer group ${
                    btn.primary
                      ? 'bg-[#3B82F6] hover:bg-[#2563EB] border-[#60A5FA]/50 text-white shadow-lg shadow-black/30'
                      : 'bg-[#181F1D]/92 hover:bg-[#222B28] border-white/12 hover:border-white/25 text-white'
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={`w-10 h-10 rounded flex items-center justify-center shrink-0 ${
                        btn.primary
                          ? 'bg-white/15 text-white'
                          : 'bg-[#111615] text-[#60A5FA] border border-white/10'
                      }`}
                    >
                      {btn.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="font-display text-xl sm:text-2xl font-bold tracking-wide leading-tight">
                        {btn.label}
                      </div>
                      <div
                        className={`text-xs sm:text-sm truncate mt-0.5 ${
                          btn.primary ? 'text-blue-100' : 'text-[#94A3B8]'
                        }`}
                      >
                        {btn.desc}
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className={`w-5 h-5 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                      btn.primary ? 'text-white' : 'text-[#94A3B8] group-hover:text-white'
                    }`}
                  />
                </button>
              ))}
            </nav>
          </div>
        </main>

        {flagStudioOpen && (
          <FlagDesignerModal
            initialFlag={persistence.playerFlag}
            onSave={onUpdateFlag}
            onClose={() => setFlagStudioOpen(false)}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // PAGE 1: START PAGE (CONQUEST · RANKED · CUSTOM MODE)
  // ============================================================================
  if (page === 'START') {
    return (
      <div className="min-h-screen bg-[#111615] text-[#E6ECEA] flex flex-col">
        <SubpageHeader
          title="Deploy Operation"
          subtitle="Select Conquest campaigns, Ranked ELO ladder, or Custom Skirmish"
          rightSlot={
            <div className="hidden md:flex items-center gap-2 text-xs font-mono-tabular text-[#94A3B8]">
              <span className="text-white">{rankTier.title}</span>
              <span aria-hidden="true">·</span>
              <span>{persistence.ranked.elo} ELO</span>
            </div>
          }
        />

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
          {/* Mode Selector: Conquest · Ranked · Custom Mode */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div
              role="tablist"
              aria-label="Game modes"
              className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto p-1 bg-[#181F1D] border border-white/10 rounded-md gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={playTab === 'CONQUEST'}
                onClick={() => setPlayTab('CONQUEST')}
                className={`min-h-[44px] px-3 sm:px-5 py-2 text-xs sm:text-sm font-medium rounded flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                  playTab === 'CONQUEST'
                    ? 'bg-[#283532] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Swords className="w-4 h-4 shrink-0" />
                <span>Conquest</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={playTab === 'RANKED'}
                onClick={() => setPlayTab('RANKED')}
                className={`min-h-[44px] px-3 sm:px-5 py-2 text-xs sm:text-sm font-medium rounded flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                  playTab === 'RANKED'
                    ? 'bg-[#283532] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Trophy className="w-4 h-4 shrink-0" />
                <span>Ranked</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={playTab === 'CUSTOM'}
                onClick={() => setPlayTab('CUSTOM')}
                className={`min-h-[44px] px-3 sm:px-5 py-2 text-xs sm:text-sm font-medium rounded flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                  playTab === 'CUSTOM'
                    ? 'bg-[#283532] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Sliders className="w-4 h-4 shrink-0" />
                <span>Custom Mode</span>
              </button>
            </div>

            <div className="text-xs font-mono-tabular text-[#94A3B8]">
              {playTab === 'CONQUEST' &&
                `${clearedOps} / ${SCENARIOS.length} Operations Cleared`}
              {playTab === 'RANKED' &&
                `${rankTier.title} · ${persistence.ranked.elo} ELO`}
              {playTab === 'CUSTOM' &&
                `Custom Skirmish · ${persistence.skirmishWins}W / ${persistence.skirmishLosses}L`}
            </div>
          </div>

          {/* 1. CONQUEST MODE */}
          {playTab === 'CONQUEST' && (
            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {SCENARIOS.map((sc) => {
                const record = persistence.completedScenarios[sc.id];
                return (
                  <article
                    key={sc.id}
                    className="bg-[#181F1D] border border-white/10 rounded-md overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      <div className="relative h-48 bg-[#232C29] overflow-hidden">
                        <img
                          src={sc.imagePath}
                          alt={sc.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#181F1D] via-transparent to-transparent" />
                      </div>

                      <div className="p-5">
                        <div className="flex items-center gap-2 text-xs text-[#94A3B8] font-mono-tabular">
                          <span>{sc.year}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{sc.location}</span>
                        </div>

                        <h2 className="mt-1.5 font-display text-2xl font-bold text-white">
                          {sc.title}
                        </h2>

                        <p className="mt-2 text-sm text-[#B6C2BE] leading-relaxed">
                          {sc.summary}
                        </p>
                      </div>
                    </div>

                    <div className="px-5 pb-5 pt-3 flex items-center justify-between gap-3 border-t border-white/5">
                      <div className="text-xs font-mono-tabular text-[#94A3B8]">
                        {record ? (
                          <span className="text-[#10B981]">
                            Cleared · Rating {record.rating}
                          </span>
                        ) : (
                          <span>AI: {sc.difficulty}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectScenario(sc.id)}
                        className="min-h-[42px] flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#3B82F6] hover:bg-[#2563EB] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Open Briefing</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          {/* 2. RANKED MODE */}
          {playTab === 'RANKED' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-[#181F1D] border border-white/10 rounded-md p-6 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-xs text-[#94A3B8]">Competitive Tactical Ladder</div>
                      <h2 className="mt-1 font-display text-3xl font-bold text-white flex items-center gap-2.5">
                        <Award
                          className="w-6 h-6 shrink-0"
                          style={{ color: rankTier.accentColor }}
                        />
                        <span>{rankTier.title}</span>
                      </h2>
                      <div className="mt-1 text-xs font-mono-tabular text-[#94A3B8]">
                        {rankTier.division} · Matched AI Commander: {rankTier.aiDifficulty}
                      </div>
                    </div>

                    <div className="text-right font-mono-tabular">
                      <div className="text-xs text-[#94A3B8]">ELO Rating</div>
                      <div className="text-3xl font-bold text-white">
                        {persistence.ranked.elo}
                      </div>
                    </div>
                  </div>

                  {rankTier.nextThreshold && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-mono-tabular text-[#94A3B8]">
                        <span>Promotion Progress</span>
                        <span>
                          {persistence.ranked.elo} / {rankTier.nextThreshold} ELO
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[#111615] rounded overflow-hidden">
                        <div
                          className="h-full bg-[#3B82F6] transition-all"
                          style={{
                            width: `${Math.max(
                              6,
                              Math.min(
                                100,
                                Math.round(((persistence.ranked.elo % 150) / 150) * 100)
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-white/10 text-xs font-mono-tabular">
                    <div>
                      <div className="text-[#94A3B8]">WINS / LOSSES</div>
                      <div className="mt-1 text-base font-semibold text-white">
                        {persistence.ranked.wins}W · {persistence.ranked.losses}L
                      </div>
                    </div>
                    <div>
                      <div className="text-[#94A3B8]">WIN RATE</div>
                      <div className="mt-1 text-base font-semibold text-white">
                        {rankedWinRate}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[#94A3B8]">WIN STREAK</div>
                      <div className="mt-1 text-base font-semibold text-[#10B981]">
                        {persistence.ranked.streak}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#94A3B8]">PEAK ELO</div>
                      <div className="mt-1 text-base font-semibold text-[#F59E0B]">
                        {persistence.ranked.bestElo}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-white/10">
                  <h3 className="text-xs font-semibold text-[#94A3B8] mb-2.5">
                    Recent Ranked Engagements
                  </h3>
                  {persistence.ranked.recentMatches.length === 0 ? (
                    <p className="text-xs text-[#94A3B8]">
                      No ranked battles recorded yet. Complete a match to establish your tactical rating.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs font-mono-tabular">
                      {persistence.ranked.recentMatches.slice(0, 4).map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between py-1.5 border-b border-white/5 last:border-b-0"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={
                                m.result === 'VICTORY'
                                  ? 'text-[#10B981] font-semibold'
                                  : 'text-[#F87171] font-semibold'
                              }
                            >
                              {m.result === 'VICTORY' ? 'WIN' : 'LOSS'}
                            </span>
                            <span className="text-white truncate">{m.mapName}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-[#94A3B8]">{m.difficulty}</span>
                            <span
                              className={
                                m.eloDelta >= 0 ? 'text-[#10B981]' : 'text-[#F87171]'
                              }
                            >
                              {m.eloDelta >= 0 ? `+${m.eloDelta}` : m.eloDelta} ELO
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 bg-[#181F1D] border border-white/10 rounded-md p-6 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="text-xs text-[#94A3B8]">Next Ranked Assignment</div>
                  <h3 className="font-display text-2xl font-bold text-white">
                    {rankedMap.name}
                  </h3>
                  <p className="text-sm text-[#B6C2BE] leading-relaxed">
                    {rankedMap.subtitle}
                  </p>

                  <div className="pt-3 border-t border-white/10 space-y-2 text-xs font-mono-tabular text-[#CBD5E1]">
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">Sector Count</span>
                      <span>{rankedMap.sectors.length} Sectors</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">AI Opponent Tier</span>
                      <span className="text-[#F59E0B]">{rankTier.aiDifficulty}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">Starting Logistics</span>
                      <span>480 MP · 150 MUN</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#94A3B8]">Fog of War</span>
                      <span>Strict Line-of-Sight</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onStartSkirmish({
                      mapId: rankedMap.id,
                      difficulty: rankTier.aiDifficulty,
                      startingResources: 'STANDARD',
                      startingManpower: 480,
                      startingMunitions: 150,
                      winCondition: 'HOLD_AND_DESTROY_FOB',
                      revealMap: false,
                      isRanked: true,
                    })
                  }
                  className="w-full min-h-[46px] py-3 px-4 bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium text-sm rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>Start Ranked Match</span>
                </button>
              </div>
            </section>
          )}

          {/* 3. CUSTOM MODE */}
          {playTab === 'CUSTOM' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-3">
                <h2 className="font-display text-xl font-bold text-white">
                  Select Tactical Battlefield
                </h2>
                <div className="space-y-2.5">
                  {mapList.map((m) => {
                    const selected = customMapId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCustomMapId(m.id)}
                        className={`w-full min-h-[68px] text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#232C29] border-[#3B82F6]'
                            : 'bg-[#181F1D] border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-display text-lg font-bold text-white">
                            {m.name}
                          </span>
                          <span className="text-xs font-mono-tabular text-[#94A3B8] shrink-0">
                            {(m.width / 1000).toFixed(1)}×{(m.height / 1000).toFixed(1)} km · {m.sectors.length} Sectors
                          </span>
                        </div>
                        <p className="mt-1 text-xs sm:text-sm text-[#B6C2BE]">{m.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 bg-[#181F1D] border border-white/10 rounded-md p-5 sm:p-6 flex flex-col justify-between space-y-5">
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-bold text-white">
                    Custom Match Rules
                  </h2>

                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-2">
                      Enemy Commander AI
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['RECRUIT', 'VETERAN', 'COMMANDER'] as AIDifficulty[]).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setCustomDifficulty(d)}
                          className={`min-h-[42px] py-2 px-2 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                            customDifficulty === d
                              ? 'bg-[#283532] border-[#3B82F6] text-white'
                              : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-2">
                        Starting Manpower
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[480, 650, 900].map((mp) => (
                          <button
                            key={mp}
                            type="button"
                            onClick={() => setCustomManpower(mp)}
                            className={`min-h-[40px] py-1.5 px-2 text-xs font-mono-tabular font-medium rounded border transition-colors cursor-pointer ${
                              customManpower === mp
                                ? 'bg-[#283532] border-[#3B82F6] text-white'
                                : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                            }`}
                          >
                            {mp}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-2">
                        Starting Munitions
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[150, 280, 450].map((mun) => (
                          <button
                            key={mun}
                            type="button"
                            onClick={() => setCustomMunitions(mun)}
                            className={`min-h-[40px] py-1.5 px-2 text-xs font-mono-tabular font-medium rounded border transition-colors cursor-pointer ${
                              customMunitions === mun
                                ? 'bg-[#283532] border-[#3B82F6] text-white'
                                : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                            }`}
                          >
                            {mun}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-2">
                        Victory Condition
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCustomWinCondition('HOLD_AND_DESTROY_FOB')}
                          className={`min-h-[40px] px-2.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
                            customWinCondition === 'HOLD_AND_DESTROY_FOB'
                              ? 'bg-[#283532] border-[#3B82F6] text-white'
                              : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          Conquest / FOB
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomWinCondition('CAPTURE_ALL_OBJECTIVES')}
                          className={`min-h-[40px] px-2.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
                            customWinCondition === 'CAPTURE_ALL_OBJECTIVES'
                              ? 'bg-[#283532] border-[#3B82F6] text-white'
                              : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          Key Sectors
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-2">
                        Reconnaissance Fog
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCustomRevealMap(false)}
                          className={`min-h-[40px] px-2.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
                            !customRevealMap
                              ? 'bg-[#283532] border-[#3B82F6] text-white'
                              : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          Standard Fog
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomRevealMap(true)}
                          className={`min-h-[40px] px-2.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
                            customRevealMap
                              ? 'bg-[#283532] border-[#3B82F6] text-white'
                              : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          Full Reveal
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-white/10 text-xs text-[#94A3B8] flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                    <span>
                      Custom matches let you freely test combined-arms tactics without affecting Ranked ELO.
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onStartSkirmish({
                      mapId: customMapId,
                      difficulty: customDifficulty,
                      startingResources: customManpower >= 800 ? 'HIGH' : 'STANDARD',
                      startingManpower: customManpower,
                      startingMunitions: customMunitions,
                      winCondition: customWinCondition,
                      revealMap: customRevealMap,
                      isRanked: false,
                    })
                  }
                  className="w-full min-h-[46px] py-3 px-4 bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium text-sm rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>Launch Custom Battle</span>
                </button>
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // ============================================================================
  // PAGE 2: OPTIONS / SETTINGS PAGE
  // ============================================================================
  if (page === 'OPTIONS') {
    return (
      <div className="min-h-screen bg-[#111615] text-[#E6ECEA] flex flex-col">
        <SubpageHeader
          title="Options & Settings"
          subtitle="Audio, tactical overlays, simulation speed, and touch controls"
        />

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <section className="bg-[#181F1D] border border-white/10 rounded-md p-5 sm:p-8 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Audio */}
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold text-white">
                  Audio &amp; Acoustics
                </h2>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <label htmlFor="master-volume" className="text-[#CBD5E1]">
                      Master Volume
                    </label>
                    <span className="font-mono-tabular text-xs text-white">
                      {persistence.muted
                        ? 'Muted'
                        : `${Math.round(persistence.settings.masterVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    id="master-volume"
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(persistence.settings.masterVolume * 100)}
                    onChange={(e) =>
                      onUpdateSettings({ masterVolume: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-[#3B82F6] cursor-pointer h-2 bg-[#111615] rounded"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 pt-2">
                  <div>
                    <div className="text-sm font-medium text-white">Mute All Audio</div>
                    <div className="text-xs text-[#94A3B8]">
                      Silence weapon acoustics and tactical alerts
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleMute}
                    className={`min-h-[42px] px-4 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      persistence.muted
                        ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#FCA5A5]'
                        : 'bg-[#10B981]/20 border-[#10B981] text-[#6EE7B7]'
                    }`}
                  >
                    {persistence.muted ? 'Muted' : 'Audio Active'}
                  </button>
                </div>
              </div>

              {/* Simulation & Display */}
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold text-white">
                  Simulation &amp; Display
                </h2>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">Default Battle Pace</div>
                    <div className="text-xs text-[#94A3B8]">
                      Initial simulation clock speed on deployment
                    </div>
                  </div>
                  <div className="inline-flex p-1 bg-[#141A18] border border-white/10 rounded">
                    {([1, 2] as const).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => onUpdateSettings({ defaultGameSpeed: spd })}
                        className={`min-h-[36px] px-3 py-1 text-xs font-mono-tabular font-medium rounded transition-colors cursor-pointer ${
                          persistence.settings.defaultGameSpeed === spd
                            ? 'bg-[#3B82F6] text-white'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">MGRS Coordinate Grid</div>
                    <div className="text-xs text-[#94A3B8]">
                      Show subtle 100m grid lines on terrain
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ showSectorGrid: !persistence.settings.showSectorGrid })
                    }
                    className={`min-h-[42px] px-4 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      persistence.settings.showSectorGrid
                        ? 'bg-[#283532] border-[#3B82F6] text-white'
                        : 'bg-[#141A18] border-white/10 text-[#94A3B8]'
                    }`}
                  >
                    {persistence.settings.showSectorGrid ? 'Enabled' : 'Hidden'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">Acoustic Sound Ripples</div>
                    <div className="text-xs text-[#94A3B8]">
                      Show gunshot sound rings in fog of war
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        showAcousticRipples: !persistence.settings.showAcousticRipples,
                      })
                    }
                    className={`min-h-[42px] px-4 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      persistence.settings.showAcousticRipples
                        ? 'bg-[#283532] border-[#3B82F6] text-white'
                        : 'bg-[#141A18] border-white/10 text-[#94A3B8]'
                    }`}
                  >
                    {persistence.settings.showAcousticRipples ? 'Enabled' : 'Hidden'}
                  </button>
                </div>
              </div>
            </div>

            {/* Command Base Flag & Career Data */}
            <div className="pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <FactionFlagSvg flag={persistence.playerFlag} className="w-16 h-10" />
                <div>
                  <div className="text-sm font-medium text-white">Command Base Flag</div>
                  <div className="text-xs text-[#94A3B8]">
                    Design the custom banner flown on your FOB and captured sectors
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFlagStudioOpen(true)}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold bg-[#283532] hover:bg-[#334440] border border-[#3B82F6]/60 text-white rounded flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Open Flag Studio</span>
              </button>
            </div>

            {/* Touch & Data */}
            <div className="pt-6 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-white">One-Tap Touch Orders</div>
                  <div className="text-xs text-[#94A3B8]">
                    On touchscreens, tap ground or enemy to command selected squads immediately
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      touchOneTapOrders: !persistence.settings.touchOneTapOrders,
                    })
                  }
                  className={`min-h-[42px] px-4 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                    persistence.settings.touchOneTapOrders
                      ? 'bg-[#283532] border-[#3B82F6] text-white'
                      : 'bg-[#141A18] border-white/10 text-[#94A3B8]'
                  }`}
                >
                  {persistence.settings.touchOneTapOrders ? 'Enabled' : 'Select Only'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-white">Career &amp; Ranked Data</div>
                  <div className="text-xs text-[#94A3B8]">
                    Clear saved operation medals, skirmish tallies, and ELO rating
                  </div>
                </div>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="min-h-[42px] flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#141A18] hover:bg-[#3A2424] border border-white/10 hover:border-[#EF4444]/60 rounded text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Progress</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onResetProgress();
                        setConfirmReset(false);
                      }}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#EF4444] hover:bg-[#DC2626] text-white rounded cursor-pointer"
                    >
                      Confirm Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#141A18] border border-white/10 text-[#CBD5E1] rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>
        </main>

        {flagStudioOpen && (
          <FlagDesignerModal
            initialFlag={persistence.playerFlag}
            onSave={onUpdateFlag}
            onClose={() => setFlagStudioOpen(false)}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // PAGE 3: HOW TO PLAY PAGE
  // ============================================================================
  if (page === 'HOW_TO_PLAY') {
    return (
      <div className="min-h-screen bg-[#111615] text-[#E6ECEA] flex flex-col">
        <SubpageHeader
          title="How to Play"
          subtitle="Master modern squad doctrine, suppression fire, flanking, and cross-device controls"
        />

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <section className="bg-[#181F1D] border border-white/10 rounded-md p-5 sm:p-8 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
              <div className="space-y-2">
                <h2 className="font-display text-xl font-bold text-white">
                  01. Cover &amp; Fortification
                </h2>
                <p className="text-[#B6C2BE] leading-relaxed">
                  Position infantry behind sandbags, concrete barriers, or tree lines. Light Cover cuts damage and suppression by 35%. Heavy Cover and garrisoned buildings reduce incoming damage by 65%.
                </p>
              </div>
              <div className="space-y-2">
                <h2 className="font-display text-xl font-bold text-white">
                  02. Suppression &amp; Pinning
                </h2>
                <p className="text-[#B6C2BE] leading-relaxed">
                  Sustained HMG and rifle fire forces targets from Clear to Suppressed (slower pace and lower accuracy) and Pinned (prone, stalled). Dropping below 20% morale breaks a squad until rallied.
                </p>
              </div>
              <div className="space-y-2">
                <h2 className="font-display text-xl font-bold text-white">
                  03. Flanking, Ammo &amp; Triage
                </h2>
                <p className="text-[#B6C2BE] leading-relaxed">
                  Side and rear shots bypass directional cover for 1.55x damage. Keep squads supplied near your FOB, owned sectors, or MRAPs, and keep a Combat Medic close to stabilize wounded soldiers.
                </p>
              </div>
            </div>

            <div className="pt-6 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-8">
              <div>
                <h2 className="font-display text-xl font-bold text-white mb-3">
                  Desktop Mouse &amp; Keyboard
                </h2>
                <div className="space-y-2 text-xs font-mono-tabular text-[#B6C2BE]">
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Left Click / Drag</span>
                    <span>Select Squad / Box Select</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Right Click Ground</span>
                    <span>Move &amp; Snap to Cover</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Right Click Unit / Bldg</span>
                    <span>Focus Fire / Garrison</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">A · F · P · R · Space</span>
                    <span>Attack-Move · Suppress · Prone · Retreat · Pause</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">WASD / Wheel · G · Tab</span>
                    <span>Pan &amp; Zoom · Center FOB · Cycle Squad</span>
                  </div>
                </div>
              </div>

              <div>
                <h2 className="font-display text-xl font-bold text-white mb-3">
                  Mobile &amp; Tablet Touch
                </h2>
                <div className="space-y-2 text-xs font-mono-tabular text-[#B6C2BE]">
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Tap Friendly / FOB</span>
                    <span>Select Unit or Base</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Tap Ground / Enemy</span>
                    <span>Move, Focus Fire, or Garrison</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">1-Finger Drag</span>
                    <span>Pan Battlefield Camera</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">2-Finger Pinch</span>
                    <span>Smooth Zoom In / Out</span>
                  </div>
                  <div className="flex justify-between gap-4 py-1.5 border-b border-white/5">
                    <span className="text-white">Box Select Toggle</span>
                    <span>Drag Rectangle to Multi-Select</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-6 border-t border-white/10">
              <h2 className="font-display text-xl font-bold text-white mb-3">
                Field Engineering Structures (Pioneer Builder)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {BUILDING_ORDER.map((kind) => {
                  const b = BUILDING_DEFS[kind];
                  return (
                    <div
                      key={kind}
                      className="p-4 bg-[#141A18] border border-white/10 rounded space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">{b.name}</span>
                        <span className="text-xs font-mono-tabular text-[#94A3B8]">
                          {b.manpowerCost} MP · {b.munitionsCost} MUN
                        </span>
                      </div>
                      <div className="text-xs text-[#10B981]">{b.role}</div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">{b.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-6 border-t border-white/10">
              <h2 className="font-display text-xl font-bold text-white mb-3">
                Infantry &amp; Combined Arms Roster
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {UNIT_ORDER.map((type) => {
                  const u = UNIT_DEFS[type];
                  return (
                    <div
                      key={type}
                      className="p-4 bg-[#141A18] border border-white/10 rounded space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">{u.name}</span>
                        <span className="text-xs font-mono-tabular text-[#94A3B8]">
                          {u.manpowerCost} MP · {u.munitionsCost} MUN
                        </span>
                      </div>
                      <div className="text-xs text-[#60A5FA]">{u.role}</div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">{u.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // ============================================================================
  // PAGE 4: ABOUT PAGE
  // ============================================================================
  return (
    <div className="min-h-screen bg-[#111615] text-[#E6ECEA] flex flex-col">
      <SubpageHeader
        title="About Frontline Doctrine"
        subtitle="Modern infantry tactical simulation inspired by classic real-time strategy command"
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <section className="bg-[#181F1D] border border-white/10 rounded-md p-5 sm:p-8 space-y-6">
          <div className="space-y-4 text-sm sm:text-base text-[#CBD5E1] leading-relaxed max-w-3xl">
            <p>
              Frontline Doctrine brings real-world modern infantry and combined-arms warfare (2000s–present) to an accessible top-down tactical battlefield. Rather than throwing anonymous hitpoints at an enemy base, every squad fights as individual soldiers reacting to directional cover, suppression fire, weapon reload cycles, fatigue, flanking fire, and battlefield triage.
            </p>
            <p>
              Hold intersections with tripod-mounted heavy machine guns, mask advances with smoke grenades, detect unseen fireteams by acoustic gunfire ripples in fog of war, and coordinate anti-armor and main battle tank pushes across urban compounds and desert corridors.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-6 border-t border-white/10 text-sm">
            <div className="p-4 bg-[#141A18] border border-white/10 rounded space-y-1.5">
              <div className="font-display text-lg font-bold text-white">
                Conquest Operations
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Five scripted theaters with distinct terrain, bridged river crossings, active airbases, mountain passes, and combined-arms engagements.
              </p>
            </div>
            <div className="p-4 bg-[#141A18] border border-white/10 rounded space-y-1.5">
              <div className="font-display text-lg font-bold text-white">
                Ranked ELO Ladder
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Climb seven military divisions from Corporal to Brigadier General as enemy AI command adapts to your rating.
              </p>
            </div>
            <div className="p-4 bg-[#141A18] border border-white/10 rounded space-y-1.5">
              <div className="font-display text-lg font-bold text-white">
                Play on Any Device
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Adaptive layout and dual input engine supporting desktop mouse/keyboard controls as well as touch tap, pan, and pinch-zoom on phones and tablets.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
