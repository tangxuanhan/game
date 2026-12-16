import React from 'react';
import { Home, RotateCcw } from 'lucide-react';
import { BattleState } from '../game/types';

interface AfterActionModalProps {
  state: BattleState;
  rankedDelta?: number | null;
  newRankTitle?: string | null;
  newElo?: number | null;
  onPlayAgain: () => void;
  onReturnMenu: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function computeTacticalRating(state: BattleState): 'S' | 'A' | 'B' {
  const ratio = state.stats.hostileCasualties / Math.max(1, state.stats.friendlyCasualties);
  if (ratio >= 2.2 && state.stats.squadsLost <= 1) return 'S';
  if (ratio >= 1.3 || state.stats.flanksExecuted >= 4) return 'A';
  return 'B';
}

export const AfterActionModal: React.FC<AfterActionModalProps> = ({
  state,
  rankedDelta,
  newRankTitle,
  newElo,
  onPlayAgain,
  onReturnMenu,
}) => {
  const isVictory = state.outcome === 'VICTORY';
  const rating = isVictory ? computeTacticalRating(state) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-[#1A211F] border border-white/15 rounded-md max-w-lg w-full p-5 sm:p-8 space-y-6 max-h-[92vh] overflow-y-auto">
        <div>
          <div
            className={`text-xs font-mono-tabular font-semibold tracking-wider ${
              isVictory ? 'text-[#10B981]' : 'text-[#EF4444]'
            }`}
          >
            {isVictory ? 'OPERATION ACCOMPLISHED' : 'OPERATION FAILED'}
          </div>
          <h2 className="mt-1 font-display text-3xl sm:text-4xl font-bold text-white">
            {isVictory ? 'Tactical Victory' : 'Forces Neutralized'}
          </h2>
          <p className="mt-2 text-sm text-[#B6C2BE]">{state.outcomeReason}</p>
        </div>

        {state.isRanked && typeof rankedDelta === 'number' && (
          <div className="p-3.5 bg-[#141A18] border border-white/10 rounded flex items-center justify-between gap-4 text-xs font-mono-tabular">
            <div>
              <div className="text-[#94A3B8]">RANKED STANDING</div>
              <div className="mt-0.5 text-sm font-semibold text-white">
                {newRankTitle} · {newElo} ELO
              </div>
            </div>
            <div
              className={`text-base font-bold ${
                rankedDelta >= 0 ? 'text-[#10B981]' : 'text-[#F87171]'
              }`}
            >
              {rankedDelta >= 0 ? `+${rankedDelta}` : rankedDelta} ELO
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 py-4 border-y border-white/10 text-xs font-mono-tabular">
          <div>
            <div className="text-[#94A3B8]">DURATION</div>
            <div className="mt-0.5 text-base font-semibold text-white">
              {formatDuration(state.stats.elapsedSeconds)}
            </div>
          </div>
          <div>
            <div className="text-[#94A3B8]">TACTICAL RATING</div>
            <div className="mt-0.5 text-base font-semibold text-[#F59E0B]">
              {rating ? `Class ${rating}` : 'Incomplete'}
            </div>
          </div>
          <div>
            <div className="text-[#94A3B8]">HOSTILES NEUTRALIZED</div>
            <div className="mt-0.5 text-base font-semibold text-[#10B981]">
              {state.stats.hostileCasualties} Soldiers
            </div>
          </div>
          <div>
            <div className="text-[#94A3B8]">FRIENDLY CASUALTIES</div>
            <div className="mt-0.5 text-base font-semibold text-[#F87171]">
              {state.stats.friendlyCasualties} Soldiers
            </div>
          </div>
          <div>
            <div className="text-[#94A3B8]">FLANKING STRIKES</div>
            <div className="mt-0.5 text-base font-semibold text-white">
              {state.stats.flanksExecuted}
            </div>
          </div>
          <div>
            <div className="text-[#94A3B8]">SECTORS CAPTURED</div>
            <div className="mt-0.5 text-base font-semibold text-white">
              {state.stats.sectorsCaptured}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onReturnMenu}
            className="min-h-[44px] flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#141A18] hover:bg-[#232C29] border border-white/10 rounded-md text-[#CBD5E1] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Home className="w-4 h-4" />
            <span>Main Menu</span>
          </button>

          <button
            type="button"
            onClick={onPlayAgain}
            className="min-h-[44px] flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#3B82F6] hover:bg-[#2563EB] text-white rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Play Again</span>
          </button>
        </div>
      </div>
    </div>
  );
};
