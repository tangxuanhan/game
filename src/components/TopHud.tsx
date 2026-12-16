import React from 'react';
import { BookOpen, LogOut, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { getSupplyCap, getSupplyUsed } from '../game/engine';
import { BattleState } from '../game/types';

interface TopHudProps {
  state: BattleState;
  paused: boolean;
  gameSpeed: 1 | 2;
  muted: boolean;
  onTogglePause: () => void;
  onToggleSpeed: () => void;
  onToggleMute: () => void;
  onOpenManual: () => void;
  onExit: () => void;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TopHud: React.FC<TopHudProps> = ({
  state,
  paused,
  gameSpeed,
  muted,
  onTogglePause,
  onToggleSpeed,
  onToggleMute,
  onOpenManual,
  onExit,
}) => {
  const supplyUsed = getSupplyUsed(state, 'FRIENDLY');
  const supplyCap = getSupplyCap(state, 'FRIENDLY');

  const friendlySectors = state.sectors.filter((s) => s.owner === 'FRIENDLY').length;
  const hostileSectors = state.sectors.filter((s) => s.owner === 'HOSTILE').length;
  const objectiveSectors = state.sectors.filter((s) => s.isObjective);
  const objFriendly = objectiveSectors.filter((s) => s.owner === 'FRIENDLY').length;

  return (
    <header className="min-h-12 bg-[#161C1A] border-b border-white/10 px-2.5 sm:px-4 py-1 flex items-center justify-between gap-2 sm:gap-4 select-none shrink-0">
      {/* Left: Economy & Supply */}
      <div className="flex items-center gap-2.5 sm:gap-5 text-[11px] sm:text-xs font-mono-tabular whitespace-nowrap min-w-0">
        <div className="flex items-center gap-1 sm:gap-1.5">
          <span className="text-[#94A3B8] hidden sm:inline">MANPOWER</span>
          <span className="text-[#94A3B8] sm:hidden">MP</span>
          <span className="text-xs sm:text-sm font-semibold text-white">
            {Math.floor(state.friendlyManpower)}
          </span>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5">
          <span className="text-[#94A3B8] hidden sm:inline">MUNITIONS</span>
          <span className="text-[#94A3B8] sm:hidden">MUN</span>
          <span className="text-xs sm:text-sm font-semibold text-[#F59E0B]">
            {Math.floor(state.friendlyMunitions)}
          </span>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5">
          <span className="text-[#94A3B8] hidden sm:inline">SQUADS</span>
          <span className="text-[#94A3B8] sm:hidden">SQD</span>
          <span className="text-xs sm:text-sm font-semibold text-[#E6ECEA]">
            {supplyUsed}/{supplyCap}
          </span>
        </div>
        <div className="flex md:hidden items-center gap-1 text-[#F59E0B]">
          <span>OBJ</span>
          <span className="font-semibold">
            {objFriendly}/{objectiveSectors.length}
          </span>
        </div>
      </div>

      {/* Center: Sector & Objective Progress (Desktop) */}
      <div className="hidden lg:flex items-center gap-5 text-xs font-mono-tabular whitespace-nowrap">
        <div className="flex items-center gap-2">
          <span className="text-[#60A5FA]">ALLY {friendlySectors}</span>
          <span className="text-[#64748B]">/</span>
          <span className="text-[#CBD5E1]">SECTORS {state.sectors.length}</span>
          <span className="text-[#64748B]">/</span>
          <span className="text-[#F87171]">HOSTILE {hostileSectors}</span>
        </div>
        <span className="text-white/15">|</span>
        <div className="text-[#F59E0B]">
          OBJECTIVES: {objFriendly}/{objectiveSectors.length} HELD
        </div>
        <span className="text-white/15">|</span>
        <div className="text-[#CBD5E1]">{formatClock(state.stats.elapsedSeconds)}</div>
      </div>

      {/* Right: Simulation Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <span className="hidden sm:inline lg:hidden text-xs font-mono-tabular text-[#CBD5E1] mr-1">
          {formatClock(state.stats.elapsedSeconds)}
        </span>

        <button
          type="button"
          onClick={onToggleSpeed}
          className="min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1 text-xs font-mono-tabular font-medium bg-[#222A27] hover:bg-[#2C3633] border border-white/10 rounded text-white transition-colors whitespace-nowrap cursor-pointer"
        >
          {gameSpeed}x
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          aria-label={paused ? 'Resume' : 'Pause'}
          className={`min-h-[36px] flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium border rounded transition-colors whitespace-nowrap cursor-pointer ${
            paused
              ? 'bg-[#F59E0B] border-[#F59E0B] text-[#111615]'
              : 'bg-[#222A27] hover:bg-[#2C3633] border-white/10 text-white'
          }`}
        >
          {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{paused ? 'Resume' : 'Pause'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenManual}
          aria-label="Field Manual"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 bg-[#222A27] hover:bg-[#2C3633] border border-white/10 rounded text-[#CBD5E1] transition-colors cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? 'Unmute' : 'Mute'}
          className="hidden sm:flex min-h-[36px] min-w-[36px] items-center justify-center p-1.5 bg-[#222A27] hover:bg-[#2C3633] border border-white/10 rounded text-[#CBD5E1] transition-colors cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#10B981]" />}
        </button>

        <button
          type="button"
          onClick={onExit}
          aria-label="Exit to menu"
          className="min-h-[36px] flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#222A27] hover:bg-[#3A2424] border border-white/10 rounded text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Exit</span>
        </button>
      </div>
    </header>
  );
};
