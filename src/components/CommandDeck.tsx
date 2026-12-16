import React, { useEffect, useRef, useState } from 'react';
import { Award, Crosshair, DoorOpen, Flame, Hammer, Home, Map as MapIcon, Shield, TriangleAlert, Undo2, X } from 'lucide-react';
import {
  ABILITY_DEFS,
  BUILDING_DEFS,
  BUILDING_ORDER,
  COVER_MODIFIERS,
  UNIT_DEFS,
  UNIT_ORDER,
} from '../game/constants';
import { getSuppressionState, getSupplyCap, getSupplyUsed } from '../game/engine';
import { CameraState, renderMinimap } from '../game/renderer';
import { AbilityId, BattleState, BuildableKind, UnitType, Vec2 } from '../game/types';
import { FactionFlagSvg } from './FlagDesignerModal';

interface CommandDeckProps {
  state: BattleState;
  camera: CameraState;
  viewportSize: { w: number; h: number };
  onPanCamera: (worldPos: Vec2) => void;
  onSelectFob: () => void;
  onSelectSquad: (squadId: string) => void;
  onQueueUnit: (unitType: UnitType) => void;
  onTriggerAbility: (squadId: string, abilityId: AbilityId) => void;
  onSelectBuildTarget: (squadId: string, buildingKind: BuildableKind) => void;
  onToggleStance: (squadId: string) => void;
  onTogglePosture: (squadId: string) => void;
  onEjectGarrison: (squadId: string) => void;
  onRetreat: (squadIds: string[]) => void;
  onToggleAttackMove: () => void;
  onToggleSuppressMode: () => void;
}

export const CommandDeck: React.FC<CommandDeckProps> = ({
  state,
  camera,
  viewportSize,
  onPanCamera,
  onSelectFob,
  onSelectSquad,
  onQueueUnit,
  onTriggerAbility,
  onSelectBuildTarget,
  onToggleStance,
  onTogglePosture,
  onEjectGarrison,
  onRetreat,
  onToggleAttackMove,
  onToggleSuppressMode,
}) => {
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const mobileMinimapRef = useRef<HTMLCanvasElement | null>(null);
  const draggingMinimap = useRef(false);
  const [mobileMapOpen, setMobileMapOpen] = useState(false);
  const [buildCategory, setBuildCategory] = useState<'INFANTRY' | 'VEHICLE'>('INFANTRY');

  useEffect(() => {
    const canvas = minimapRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderMinimap(ctx, canvas.width, canvas.height, state, camera, viewportSize.w, viewportSize.h);
      }
    }
    const mCanvas = mobileMinimapRef.current;
    if (mCanvas && mobileMapOpen) {
      const mctx = mCanvas.getContext('2d');
      if (mctx) {
        renderMinimap(mctx, mCanvas.width, mCanvas.height, state, camera, viewportSize.w, viewportSize.h);
      }
    }
  }, [state, camera, viewportSize, mobileMapOpen]);

  const handleMinimapPointer = (
    e: React.PointerEvent<HTMLCanvasElement>,
    targetCanvas: HTMLCanvasElement | null
  ) => {
    if (!targetCanvas) return;
    const rect = targetCanvas.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    onPanCamera({ x: rx * state.width, y: ry * state.height });
  };

  const selectedSquads = state.squads.filter(
    (s) => s.faction === 'FRIENDLY' && state.selectedSquadIds.includes(s.id) && s.soldiers.length > 0
  );
  const primarySquad = selectedSquads[0] ?? null;
  const friendlyFob = state.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
  const selectedBuilding = state.selectedBuildingId
    ? state.buildings.find((b) => b.id === state.selectedBuildingId && b.faction === 'FRIENDLY' && b.hp > 0) ?? null
    : null;
  const activeProdBuilding =
    selectedBuilding && (selectedBuilding.isCommandBase || (selectedBuilding.kind === 'MOTOR_POOL' && !selectedBuilding.isConstructing))
      ? selectedBuilding
      : friendlyFob;
  const prodBuildingSelected = Boolean(selectedBuilding);
  const showProduction = !primarySquad || prodBuildingSelected;

  const supplyUsed = getSupplyUsed(state, 'FRIENDLY');
  const supplyCap = getSupplyCap(state, 'FRIENDLY');
  const supplyFull = supplyUsed >= supplyCap;

  const isMotorPoolProd = activeProdBuilding?.kind === 'MOTOR_POOL';
  const effectiveCategory = isMotorPoolProd ? 'VEHICLE' : buildCategory;
  const visibleUnits = UNIT_ORDER.filter((t) => UNIT_DEFS[t].category === effectiveCategory);

  const selectedBuildingInfo =
    selectedBuilding && selectedBuilding.kind in BUILDING_DEFS
      ? BUILDING_DEFS[selectedBuilding.kind as BuildableKind]
      : null;

  return (
    <footer className="relative bg-[#161C1A] border-t border-white/10 px-2.5 sm:px-4 py-2 sm:py-2.5 grid grid-cols-1 lg:grid-cols-12 gap-2.5 sm:gap-4 select-none shrink-0 lg:h-44">
      {/* Mobile/Tablet Floating Minimap Drawer */}
      {mobileMapOpen && (
        <div className="lg:hidden absolute bottom-full left-2.5 mb-2 p-2 bg-[#161C1A] border border-white/20 rounded-md shadow-xl z-30">
          <div className="flex items-center justify-between gap-2 pb-1.5">
            <span className="text-[11px] font-mono-tabular text-[#CBD5E1]">Tactical Map</span>
            <button
              type="button"
              onClick={() => setMobileMapOpen(false)}
              aria-label="Close tactical map"
              className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <canvas
            ref={mobileMinimapRef}
            width={220}
            height={140}
            onPointerDown={(e) => {
              draggingMinimap.current = true;
              handleMinimapPointer(e, mobileMinimapRef.current);
            }}
            onPointerMove={(e) => {
              if (draggingMinimap.current) handleMinimapPointer(e, mobileMinimapRef.current);
            }}
            onPointerUp={() => {
              draggingMinimap.current = false;
            }}
            onPointerLeave={() => {
              draggingMinimap.current = false;
            }}
            className="block cursor-crosshair w-[220px] h-[140px] rounded border border-white/10 bg-[#111615] touch-none"
          />
        </div>
      )}

      {/* Zone 1: Interactive Minimap (Desktop) */}
      <div className="hidden lg:flex lg:col-span-3 items-center gap-3">
        <div className="relative rounded border border-white/15 overflow-hidden bg-[#111615] shrink-0">
          <canvas
            ref={minimapRef}
            width={220}
            height={140}
            onPointerDown={(e) => {
              draggingMinimap.current = true;
              handleMinimapPointer(e, minimapRef.current);
            }}
            onPointerMove={(e) => {
              if (draggingMinimap.current) handleMinimapPointer(e, minimapRef.current);
            }}
            onPointerUp={() => {
              draggingMinimap.current = false;
            }}
            onPointerLeave={() => {
              draggingMinimap.current = false;
            }}
            className="block cursor-crosshair w-[190px] xl:w-[220px] h-[132px] touch-none"
          />
        </div>
      </div>

      {/* Zone 2: Selected Squad / Structure Inspector */}
      <div className="lg:col-span-4 bg-[#1B2220] border border-white/10 rounded px-3 sm:px-4 py-2 flex flex-col justify-between overflow-hidden">
        {primarySquad ? (
          <>
            {(() => {
              const def = UNIT_DEFS[primarySquad.type];
              const supState = getSuppressionState(primarySquad.suppression);
              const coverInfo = COVER_MODIFIERS[primarySquad.coverLevel];
              const totalHp = primarySquad.soldiers.reduce((s, sol) => s + sol.hp, 0);
              const maxHp = def.squadSize * def.hpPerSoldier;
              const outOfAmmo = primarySquad.magAmmo === 0 && primarySquad.reserveMags === 0;

              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-display text-base sm:text-lg font-bold text-white truncate">
                          {selectedSquads.length > 1
                            ? `${selectedSquads.length} Squads Selected`
                            : `${def.name} · ${primarySquad.callsign}`}
                        </span>
                        {selectedSquads.length === 1 && primarySquad.veterancy > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[10px] font-mono-tabular font-semibold text-[#FBBF24] shrink-0"
                            title={`Veterancy Rank ${primarySquad.veterancy} (${primarySquad.kills} kills)`}
                          >
                            <Award className="w-3 h-3" />
                            <span>R{primarySquad.veterancy}</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] sm:text-xs text-[#94A3B8] truncate hidden sm:block">
                        {selectedSquads.length > 1
                          ? 'Group Tactical Order Mode'
                          : primarySquad.order === 'CONSTRUCT'
                          ? `${def.role} · Constructing / Repairing`
                          : primarySquad.order === 'SUPPRESS_ZONE'
                          ? `${def.role} · Suppressing Zone`
                          : def.role}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {primarySquad.garrisonBuildingId && (
                        <button
                          type="button"
                          onClick={() => onEjectGarrison(primarySquad.id)}
                          className="min-h-[34px] flex items-center gap-1 px-2 py-1 text-xs font-medium bg-[#283532] hover:bg-[#334440] border border-white/10 rounded text-white cursor-pointer whitespace-nowrap"
                        >
                          <DoorOpen className="w-3.5 h-3.5" />
                          <span>Exit</span>
                        </button>
                      )}
                      {!def.isVehicle && (
                        <button
                          type="button"
                          onClick={() => onTogglePosture(primarySquad.id)}
                          className={`min-h-[34px] px-2 py-1 text-xs font-medium border rounded cursor-pointer whitespace-nowrap ${
                            primarySquad.posture === 'PRONE'
                              ? 'bg-[#3B82F6]/20 border-[#3B82F6] text-[#93C5FD]'
                              : 'bg-[#222A27] hover:bg-[#2C3633] border-white/10 text-[#CBD5E1]'
                          }`}
                        >
                          {primarySquad.posture === 'PRONE' ? 'Prone' : 'Mobile'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleStance(primarySquad.id)}
                        className={`min-h-[34px] px-2 py-1 text-xs font-medium border rounded cursor-pointer whitespace-nowrap ${
                          primarySquad.stance === 'HOLD_FIRE'
                            ? 'bg-[#F59E0B]/20 border-[#F59E0B] text-[#FBBF24]'
                            : 'bg-[#222A27] hover:bg-[#2C3633] border-white/10 text-[#CBD5E1]'
                        }`}
                      >
                        {primarySquad.stance === 'HOLD_FIRE' ? 'Ambush' : 'Fire Will'}
                      </button>
                    </div>
                  </div>

                  {/* Multi-squad quick chips or single-squad telemetry */}
                  {selectedSquads.length > 1 ? (
                    <div className="flex flex-wrap gap-1.5 my-1">
                      {selectedSquads.slice(0, 6).map((sq) => (
                        <button
                          key={sq.id}
                          type="button"
                          onClick={() => onSelectSquad(sq.id)}
                          className="px-2 py-1 text-xs font-mono-tabular bg-[#141A18] hover:bg-[#283532] border border-white/10 rounded text-[#CBD5E1] cursor-pointer"
                        >
                          {sq.callsign} ({sq.soldiers.length})
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-2 my-1 text-[11px] sm:text-xs font-mono-tabular">
                      <div>
                        <div className="text-[#94A3B8]">STRENGTH</div>
                        <div className="text-white font-semibold">
                          {primarySquad.soldiers.length}/{def.squadSize} · {Math.ceil(totalHp)}/{maxHp}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#94A3B8]">AMMO</div>
                        <div
                          className={`font-semibold ${
                            outOfAmmo
                              ? 'text-[#F87171]'
                              : primarySquad.reloadTimer > 0
                              ? 'text-[#FBBF24]'
                              : 'text-white'
                          }`}
                        >
                          {outOfAmmo
                            ? 'EMPTY'
                            : primarySquad.reloadTimer > 0
                            ? `RLD ${primarySquad.reloadTimer.toFixed(1)}s`
                            : `${primarySquad.magAmmo}/${primarySquad.maxMagAmmo} · ${primarySquad.reserveMags}M`}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#94A3B8]">MORALE</div>
                        <div
                          className={`font-semibold ${
                            primarySquad.morale <= 30
                              ? 'text-[#F87171]'
                              : primarySquad.morale <= 60
                              ? 'text-[#FBBF24]'
                              : 'text-[#34D399]'
                          }`}
                        >
                          {Math.round(primarySquad.morale)}% {primarySquad.isBroken ? 'BROKEN' : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#94A3B8]">STATUS</div>
                        <div
                          className={`font-semibold ${
                            supState === 'PINNED'
                              ? 'text-[#F87171]'
                              : supState === 'SUPPRESSED'
                              ? 'text-[#FBBF24]'
                              : 'text-[#CBD5E1]'
                          }`}
                        >
                          {primarySquad.order === 'CONSTRUCT' ? 'BUILDING' : supState}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Explicit Cover & Tactical State Strip */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10 text-[11px] sm:text-xs font-mono-tabular">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 truncate">
                      <div className="flex items-center gap-1.5">
                        <Shield
                          className={`w-3.5 h-3.5 shrink-0 ${
                            primarySquad.coverLevel === 'HEAVY'
                              ? 'text-[#10B981]'
                              : primarySquad.coverLevel === 'LIGHT'
                              ? 'text-[#60A5FA]'
                              : 'text-[#64748B]'
                          }`}
                        />
                        <span
                          className={
                            primarySquad.coverLevel === 'HEAVY'
                              ? 'text-[#34D399]'
                              : primarySquad.coverLevel === 'LIGHT'
                              ? 'text-[#93C5FD]'
                              : 'text-[#94A3B8]'
                          }
                        >
                          {primarySquad.garrisonBuildingId ? 'GARRISON · HEAVY' : coverInfo.label}
                        </span>
                      </div>
                      {!def.isVehicle && (
                        <span className={primarySquad.stamina < 25 ? 'text-[#FBBF24]' : 'text-[#94A3B8]'}>
                          STA {Math.round(primarySquad.stamina)}%
                        </span>
                      )}
                      {primarySquad.resupplying && primarySquad.reserveMags < primarySquad.maxReserveMags && (
                        <span className="text-[#34D399]">RESUPPLY</span>
                      )}
                      {primarySquad.soldiers.some((s) => s.bleeding) && (
                        <span className="text-[#F87171]">BLEEDING</span>
                      )}
                    </div>

                    {primarySquad.flankedTimer > 0 && (
                      <span className="flex items-center gap-1 text-[#F87171] shrink-0">
                        <TriangleAlert className="w-3.5 h-3.5" />
                        <span>FLANKED</span>
                      </span>
                    )}
                  </div>
                </>
              );
            })()}
          </>
        ) : (selectedBuilding || friendlyFob) ? (
          (() => {
            const inspected = selectedBuilding ?? friendlyFob!;
            const info =
              inspected.kind in BUILDING_DEFS
                ? BUILDING_DEFS[inspected.kind as BuildableKind]
                : null;
            return (
              <div className="h-full flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {!info && <FactionFlagSvg flag={state.playerFlag} className="w-10 h-6" />}
                    <div className="min-w-0">
                      <div className="font-display text-base sm:text-lg font-bold text-white truncate">
                        {info ? info.name : 'Forward Operating Base'}
                      </div>
                      <div className="text-[11px] text-[#94A3B8] truncate">
                        {info ? info.role : 'Main Command & Reinforcement Hub'}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs font-mono-tabular text-[#94A3B8] shrink-0">
                    HP {Math.ceil(inspected.hp)}/{inspected.maxHp}
                  </div>
                </div>

                {inspected.isConstructing ? (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono-tabular">
                      <span className="text-[#FBBF24]">Under Construction</span>
                      <span className="text-[#F59E0B]">
                        {Math.round((inspected.buildProgress ?? 0) * 100)}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[#111615] rounded overflow-hidden">
                      <div
                        className="h-full bg-[#F59E0B]"
                        style={{ width: `${Math.round((inspected.buildProgress ?? 0) * 100)}%` }}
                      />
                    </div>
                  </div>
                ) : inspected.buildQueue.length > 0 ? (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono-tabular">
                      <span className="text-[#CBD5E1]">
                        Deploying: {UNIT_DEFS[inspected.buildQueue[0].unitType].name}
                      </span>
                      <span className="text-[#10B981]">
                        {inspected.buildQueue[0].remainingTime.toFixed(1)}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[#111615] rounded overflow-hidden">
                      <div
                        className="h-full bg-[#10B981]"
                        style={{
                          width: `${Math.round(
                            ((inspected.buildQueue[0].totalTime -
                              inspected.buildQueue[0].remainingTime) /
                              inspected.buildQueue[0].totalTime) *
                              100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-[#94A3B8] truncate">
                    {selectedBuildingInfo
                      ? selectedBuildingInfo.description
                      : 'Deploy Infantry, Builders, Armor & Air Support.'}
                  </div>
                )}
              </div>
            );
          })()
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
            Select a friendly squad or your Forward Operating Base.
          </div>
        )}
      </div>

      {/* Zone 3: Tactical Orders, Abilities, Construction & Reinforcements */}
      <div className="lg:col-span-5 bg-[#1B2220] border border-white/10 rounded px-3 sm:px-3.5 py-2 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10 overflow-x-auto">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setMobileMapOpen((v) => !v)}
              className={`lg:hidden min-h-[34px] flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                mobileMapOpen
                  ? 'bg-[#283532] border-[#3B82F6] text-white'
                  : 'bg-[#141A18] border-white/10 text-[#CBD5E1]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>Map</span>
            </button>

            <button
              type="button"
              onClick={onSelectFob}
              className={`min-h-[34px] flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                showProduction
                  ? 'bg-[#283532] border-[#10B981] text-white'
                  : 'bg-[#141A18] hover:bg-[#222A27] border-white/10 text-[#CBD5E1]'
              }`}
            >
              <Home className="w-3.5 h-3.5 text-[#10B981]" />
              <span>{isMotorPoolProd ? 'Motor Pool' : 'FOB'}</span>
            </button>

            {showProduction && !isMotorPoolProd && (
              <div className="flex items-center bg-[#141A18] border border-white/10 rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setBuildCategory('INFANTRY')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                    buildCategory === 'INFANTRY'
                      ? 'bg-[#283532] text-white'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Infantry
                </button>
                <button
                  type="button"
                  onClick={() => setBuildCategory('VEHICLE')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                    buildCategory === 'VEHICLE'
                      ? 'bg-[#283532] text-white'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  Armor &amp; Air
                </button>
              </div>
            )}

            {primarySquad && !prodBuildingSelected && (
              <>
                <button
                  type="button"
                  onClick={onToggleAttackMove}
                  className={`min-h-[34px] flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    state.attackMoveMode
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#111615]'
                      : 'bg-[#141A18] hover:bg-[#222A27] border-white/10 text-[#CBD5E1]'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Attack (A)</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleSuppressMode}
                  className={`min-h-[34px] flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    state.suppressMode
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#111615]'
                      : 'bg-[#141A18] hover:bg-[#222A27] border-white/10 text-[#CBD5E1]'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>Suppress (F)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRetreat(selectedSquads.map((s) => s.id))}
                  title="Retreat selected squads back to Forward Operating Base (R)"
                  className="min-h-[34px] flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border bg-[#141A18] hover:bg-[#3A2424] border-white/10 hover:border-[#EF4444]/60 text-[#CBD5E1] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5 text-[#F87171]" />
                  <span>Retreat (R)</span>
                </button>
              </>
            )}
          </div>

          {activeProdBuilding && activeProdBuilding.buildQueue.length > 0 && (
            <span className="text-[11px] font-mono-tabular text-[#10B981] whitespace-nowrap shrink-0">
              Queue {activeProdBuilding.buildQueue.length}/5
            </span>
          )}
        </div>

        {/* Squad Construction / Abilities OR FOB/Motor Pool Production */}
        {primarySquad && !prodBuildingSelected ? (
          UNIT_DEFS[primarySquad.type].canBuild ? (
            <div className="flex lg:grid lg:grid-cols-4 gap-1 pt-1.5 flex-1 items-center overflow-x-auto">
              {BUILDING_ORDER.map((bKind) => {
                const bDef = BUILDING_DEFS[bKind];
                const canAfford =
                  state.friendlyManpower >= bDef.manpowerCost &&
                  state.friendlyMunitions >= bDef.munitionsCost;
                const active =
                  state.activeBuildTarget?.squadId === primarySquad.id &&
                  state.activeBuildTarget?.buildingKind === bKind;
                return (
                  <button
                    key={bKind}
                    type="button"
                    disabled={!canAfford || primarySquad.isBroken}
                    onClick={() => onSelectBuildTarget(primarySquad.id, bKind)}
                    title={`${bDef.name}: ${bDef.description}`}
                    className={`min-w-[82px] lg:min-w-0 min-h-[48px] lg:min-h-[40px] h-full px-1.5 py-1 rounded border text-left flex flex-col justify-between transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-[#10B981]/20 border-[#10B981] text-white'
                        : 'bg-[#141A18] hover:bg-[#242E2B] border-white/10 text-[#E6ECEA]'
                    }`}
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      <Hammer className="w-3 h-3 text-[#F59E0B] shrink-0" />
                      <span className="text-[11px] font-semibold truncate">{bDef.shortLabel}</span>
                    </div>
                    <div className="text-[10px] font-mono-tabular leading-tight flex items-center justify-between gap-1">
                      <span className="text-[#CBD5E1]">{bDef.manpowerCost}</span>
                      <span className="text-[#F59E0B]">{bDef.munitionsCost}M</span>
                    </div>
                  </button>
                );
              })}

              {UNIT_DEFS[primarySquad.type].abilities.map((abId) => {
                const ab = ABILITY_DEFS[abId];
                const cd = primarySquad.abilityCooldowns[abId] ?? 0;
                const canAfford = state.friendlyMunitions >= ab.munitionsCost;
                const active =
                  state.activeAbilityTarget?.squadId === primarySquad.id &&
                  state.activeAbilityTarget?.abilityId === abId;
                return (
                  <button
                    key={abId}
                    type="button"
                    disabled={cd > 0 || !canAfford || primarySquad.isBroken}
                    onClick={() => onTriggerAbility(primarySquad.id, abId)}
                    title={ab.description}
                    className={`min-w-[78px] lg:min-w-0 min-h-[48px] lg:min-h-[40px] h-full px-1.5 py-1 rounded border text-left flex flex-col justify-between transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B] text-white'
                        : 'bg-[#141A18] hover:bg-[#242E2B] border-white/10 text-[#E6ECEA]'
                    }`}
                  >
                    <span className="text-[11px] font-semibold truncate">{ab.name}</span>
                    <span className="text-[10px] font-mono-tabular text-[#F59E0B]">
                      {cd > 0 ? `${cd.toFixed(0)}s CD` : `${ab.munitionsCost}M`}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2 pt-2 flex-1 items-center">
              {UNIT_DEFS[primarySquad.type].abilities.length > 0 ? (
                UNIT_DEFS[primarySquad.type].abilities.map((abId) => {
                  const ab = ABILITY_DEFS[abId];
                  const cd = primarySquad.abilityCooldowns[abId] ?? 0;
                  const canAfford = state.friendlyMunitions >= ab.munitionsCost;
                  const active =
                    state.activeAbilityTarget?.squadId === primarySquad.id &&
                    state.activeAbilityTarget?.abilityId === abId;

                  return (
                    <button
                      key={abId}
                      type="button"
                      disabled={cd > 0 || !canAfford || primarySquad.isBroken}
                      onClick={() => onTriggerAbility(primarySquad.id, abId)}
                      title={ab.description}
                      className={`min-h-[46px] h-full px-2.5 py-2 rounded border text-left flex flex-col justify-between transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-[#F59E0B]/20 border-[#F59E0B] text-white'
                          : 'bg-[#141A18] hover:bg-[#242E2B] border-white/10 text-[#E6ECEA]'
                      }`}
                    >
                      <span className="text-xs font-semibold truncate">{ab.name}</span>
                      <span className="text-[11px] font-mono-tabular text-[#F59E0B]">
                        {cd > 0 ? `${cd.toFixed(0)}s CD` : `${ab.munitionsCost} MUN`}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="col-span-3 text-xs text-[#94A3B8]">
                  No special munitions abilities for this team. Tap &quot;FOB&quot; to deploy reinforcements.
                </div>
              )}
            </div>
          )
        ) : (
          <div
            className={`flex lg:grid ${
              effectiveCategory === 'INFANTRY' ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
            } gap-1 pt-1.5 flex-1 overflow-x-auto pb-0.5`}
          >
            {visibleUnits.map((type) => {
              const u = UNIT_DEFS[type];
              const affordable =
                state.friendlyManpower >= u.manpowerCost &&
                state.friendlyMunitions >= u.munitionsCost &&
                !supplyFull &&
                Boolean(activeProdBuilding);
              return (
                <button
                  key={type}
                  type="button"
                  disabled={!affordable}
                  onClick={() => onQueueUnit(type)}
                  title={`${u.name}: ${u.description}`}
                  className="min-w-[82px] lg:min-w-0 min-h-[48px] lg:min-h-[40px] px-1.5 py-1 rounded border border-white/10 bg-[#141A18] hover:bg-[#242E2B] disabled:opacity-40 disabled:cursor-not-allowed text-left flex flex-col justify-between transition-colors cursor-pointer shrink-0"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-white truncate">
                      {u.shortLabel}
                    </span>
                    <span className="text-[10px] font-mono-tabular text-[#64748B] hidden xl:inline">
                      {u.hotkey}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono-tabular leading-tight flex items-center justify-between gap-1">
                    <span className="text-[#CBD5E1]">{u.manpowerCost}</span>
                    <span className={u.munitionsCost > 0 ? 'text-[#F59E0B]' : 'text-[#64748B]'}>
                      {u.munitionsCost > 0 ? `${u.munitionsCost}M` : '—'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </footer>
  );
};
