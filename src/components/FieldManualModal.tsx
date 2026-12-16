import React from 'react';
import { X } from 'lucide-react';
import { BUILDING_DEFS, BUILDING_ORDER, UNIT_DEFS, UNIT_ORDER } from '../game/constants';

interface FieldManualModalProps {
  onClose: () => void;
}

export const FieldManualModal: React.FC<FieldManualModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#1A211F] border border-white/15 rounded-md max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
          <h2 className="font-display text-2xl font-bold text-white">
            Tactical Field Manual
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close field manual"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#94A3B8] hover:text-white rounded transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-8 text-sm text-[#CBD5E1]">
          {/* Core Combat Rules */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-2">
              <h3 className="font-display text-lg font-bold text-white">
                01. Cover & Fortification
              </h3>
              <p className="leading-relaxed text-[#B6C2BE]">
                Position squads behind sandbags, concrete barriers, or tree lines.
                Light Cover cuts incoming damage and suppression by 35%. Heavy Cover and garrisoned buildings cut damage and suppression by 65%.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-display text-lg font-bold text-white">
                02. Suppression & Pinning
              </h3>
              <p className="leading-relaxed text-[#B6C2BE]">
                Sustained fire pushes squads from Clear to Suppressed (slower movement & accuracy) and Pinned (prone, stalled advance, morale loss). If morale drops below 20%, infantry break and retreat to their FOB unless rallied by a Medic.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="font-display text-lg font-bold text-white">
                03. Logistics, Flanking &amp; Triage
              </h3>
              <p className="leading-relaxed text-[#B6C2BE]">
                Side or rear fire bypasses directional cover for 1.55x damage. Squads track magazine and reserve ammo—resupply near your FOB, owned sectors, or MRAPs. Use Suppress Zone (F) to pin enemies in fog of war, listen for acoustic gunfire ripples, and keep a Medic close to stop bleeding.
              </p>
            </div>
          </section>

          {/* Controls */}
          <section className="pt-6 border-t border-white/10">
            <h3 className="font-display text-lg font-bold text-white mb-3">
              Desktop &amp; Touch Command Controls
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-xs font-mono-tabular text-[#B6C2BE]">
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Left Click / Drag (Touch Tap)</span>
                <span>Select Squad or FOB</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Right Click / Tap Ground</span>
                <span>Move &amp; Snap to Cover</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Right Click / Tap Enemy</span>
                <span>Garrison / Focus Fire</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">A · F · P · Space</span>
                <span>Attack-Move · Suppress · Prone · Pause</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Touch 1-Finger Drag</span>
                <span>Pan Battlefield Camera</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Touch 2-Finger Pinch</span>
                <span>Zoom In / Out</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">WASD / Arrows / Wheel</span>
                <span>Pan &amp; Zoom Camera</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-white/5">
                <span className="text-white">Ctrl + 1..5 / 1..5</span>
                <span>Save / Recall Squad Group</span>
              </div>
            </div>
          </section>

          {/* Constructible Field Structures */}
          <section className="pt-6 border-t border-white/10">
            <h3 className="font-display text-lg font-bold text-white mb-3">
              Tactical Field Structures (Pioneer Builder)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {BUILDING_ORDER.map((kind) => {
                const b = BUILDING_DEFS[kind];
                return (
                  <div
                    key={kind}
                    className="p-3.5 bg-[#141A18] border border-white/10 rounded space-y-1"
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
          </section>

          {/* Unit Roster */}
          <section className="pt-6 border-t border-white/10">
            <h3 className="font-display text-lg font-bold text-white mb-3">
              Modern Infantry, Armor &amp; Air Roster
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {UNIT_ORDER.map((type) => {
                const u = UNIT_DEFS[type];
                return (
                  <div
                    key={type}
                    className="p-3.5 bg-[#141A18] border border-white/10 rounded space-y-1"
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
          </section>
        </div>
      </div>
    </div>
  );
};
