import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BoxSelect, Compass, Maximize2, Minimize2, Minus, Plus, Users, XCircle } from 'lucide-react';
import { ABILITY_DEFS, UNIT_DEFS, UNIT_ORDER, getUnitSelectRadius } from '../game/constants';
import { tacticalAudio } from '../game/audio';
import {
  createInitialBattleState,
  ejectSquadFromBuilding,
  isPointVisibleToFriendly,
  issueAttackTargetOrder,
  issueBuildOrder,
  issueGarrisonOrder,
  issueMoveOrder,
  issueRepairBuildingOrder,
  issueRetreatOrder,
  issueSuppressOrder,
  queueUnitProduction,
  stepSimulation,
  triggerSquadAbility,
} from '../game/engine';
import { CameraState, renderBattlefield } from '../game/renderer';
import {
  AbilityId,
  BattleState,
  BuildableKind,
  FactionFlagConfig,
  SkirmishConfig,
  UnitType,
  UserSettings,
  Vec2,
} from '../game/types';
import { AfterActionModal } from './AfterActionModal';
import { CommandDeck } from './CommandDeck';
import { TopHud } from './TopHud';

interface BattlefieldViewProps {
  mode: 'SCENARIO' | 'SKIRMISH';
  scenarioId?: string;
  skirmishConfig?: SkirmishConfig;
  playerFlag: FactionFlagConfig;
  muted: boolean;
  settings: UserSettings;
  rankedFeedback?: { delta: number; newRankTitle: string; newElo: number } | null;
  onClearRankedFeedback: () => void;
  onToggleMute: () => void;
  onOpenManual: () => void;
  onBattleEnded: (finalState: BattleState) => void;
  onExit: () => void;
}

export const BattlefieldView: React.FC<BattlefieldViewProps> = ({
  mode,
  scenarioId,
  skirmishConfig,
  playerFlag,
  muted,
  settings,
  rankedFeedback,
  onClearRankedFeedback,
  onToggleMute,
  onOpenManual,
  onBattleEnded,
  onExit,
}) => {
  const [runKey, setRunKey] = useState(0);
  const stateRef = useRef<BattleState>(
    createInitialBattleState({ mode, scenarioId, skirmishConfig, playerFlag })
  );
  const outcomeReportedRef = useRef(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const cameraRef = useRef<CameraState>({
    x: 420,
    y: 700,
    zoom: 1,
  });
  const camTargetRef = useRef<CameraState>({
    x: 420,
    y: 700,
    zoom: 1,
  });

  const keysPressedRef = useRef<Set<string>>(new Set());
  const selectionBoxRef = useRef<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);
  const middleDragRef = useRef<{ lastX: number; lastY: number } | null>(null);
  const hoverWorldRef = useRef<Vec2 | null>(null);
  const mouseScreenRef = useRef<{ x: number; y: number } | null>(null);
  const shakeAmpRef = useRef(0);
  const seenBlastIdsRef = useRef<Set<string>>(new Set());

  // Touch gesture state
  const [touchBoxMode, setTouchBoxMode] = useState(false);
  const touchBoxModeRef = useRef(false);
  touchBoxModeRef.current = touchBoxMode;

  const touchStateRef = useRef<{
    mode: 'NONE' | 'SINGLE' | 'PINCH';
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    pinchDist: number;
  }>({
    mode: 'NONE',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    pinchDist: 0,
  });

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [gameSpeed, setGameSpeed] = useState<1 | 2>(settings.defaultGameSpeed);
  const speedRef = useRef<1 | 2>(settings.defaultGameSpeed);
  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 640 });
  const viewportRef = useRef({ w: 1200, h: 640 });
  const dprRef = useRef(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [, setUiTick] = useState(0);

  const clampCamToBounds = useCallback(
    (cam: CameraState, st: BattleState, viewW: number, viewH: number): CameraState => {
      const minZoom = Math.max(0.42, viewW / st.width, viewH / st.height);
      const zoom = Math.max(minZoom, Math.min(1.85, cam.zoom));
      const halfVisW = viewW / (2 * zoom);
      const halfVisH = viewH / (2 * zoom);
      const minX = Math.min(st.width / 2, halfVisW);
      const maxX = Math.max(st.width / 2, st.width - halfVisW);
      const minY = Math.min(st.height / 2, halfVisH);
      const maxY = Math.max(st.height / 2, st.height - halfVisH);
      return {
        x: Math.max(minX, Math.min(maxX, cam.x)),
        y: Math.max(minY, Math.min(maxY, cam.y)),
        zoom,
      };
    },
    []
  );

  const resetBattle = useCallback(() => {
    onClearRankedFeedback();
    const fresh = createInitialBattleState({ mode, scenarioId, skirmishConfig, playerFlag });
    stateRef.current = fresh;
    outcomeReportedRef.current = false;
    const fob = fresh.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase);
    const compactScreen = typeof window !== 'undefined' && window.innerWidth < 768;
    const vw = viewportRef.current.w;
    const vh = viewportRef.current.h;
    const initialCam = clampCamToBounds(
      {
        x: fob ? fob.x + 240 : fresh.width * 0.25,
        y: fob ? fob.y + 60 : fresh.height * 0.5,
        zoom: compactScreen ? 0.68 : 0.85,
      },
      fresh,
      vw,
      vh
    );
    cameraRef.current = { ...initialCam };
    camTargetRef.current = { ...initialCam };
    shakeAmpRef.current = 0;
    seenBlastIdsRef.current.clear();
    setPaused(false);
    pausedRef.current = false;
    setRunKey((k) => k + 1);
    setUiTick((t) => t + 1);
  }, [mode, scenarioId, skirmishConfig, playerFlag, onClearRankedFeedback, clampCamToBounds]);

  // Center camera on friendly FOB when mounting (clamped strictly inside viewport bounds so no black sides show)
  useEffect(() => {
    const st = stateRef.current;
    const fob = st.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase);
    if (fob) {
      const compactScreen = typeof window !== 'undefined' && window.innerWidth < 768;
      const vw = viewportRef.current.w;
      const vh = viewportRef.current.h;
      const startCam = clampCamToBounds(
        {
          x: fob.x + 240,
          y: fob.y + 60,
          zoom: compactScreen ? 0.68 : 0.85,
        },
        st,
        vw,
        vh
      );
      cameraRef.current = { ...startCam };
      camTargetRef.current = { ...startCam };
    }
  }, [runKey, clampCamToBounds]);

  const screenToWorld = useCallback((sx: number, sy: number): Vec2 => {
    const cam = cameraRef.current;
    const { w, h } = viewportRef.current;
    return {
      x: (sx - w / 2) / cam.zoom + cam.x,
      y: (sy - h / 2) / cam.zoom + cam.y,
    };
  }, []);

  // Resize observer & fullscreen sync for edge-to-edge full-viewport canvas
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(280, Math.floor(rect.width));
      const h = Math.max(200, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      dprRef.current = dpr;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      viewportRef.current = { w, h };
      setViewportSize({ w, h });
      const st = stateRef.current;
      camTargetRef.current = clampCamToBounds(camTargetRef.current, st, w, h);
      cameraRef.current = clampCamToBounds(cameraRef.current, st, w, h);
    };

    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setTimeout(updateSize, 50);
    };

    updateSize();
    const obs = new ResizeObserver(updateSize);
    obs.observe(container);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      obs.disconnect();
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [clampCamToBounds]);

  // Keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      keysPressedRef.current.add(key);

      if (key === ' ') {
        e.preventDefault();
        pausedRef.current = !pausedRef.current;
        setPaused(pausedRef.current);
      } else if (key === 'a') {
        const st = stateRef.current;
        if (st.selectedSquadIds.length > 0) {
          st.attackMoveMode = !st.attackMoveMode;
          st.suppressMode = false;
          st.activeAbilityTarget = null;
          st.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }
      } else if (key === 'f') {
        const st = stateRef.current;
        if (st.selectedSquadIds.length > 0) {
          st.suppressMode = !st.suppressMode;
          st.attackMoveMode = false;
          st.activeAbilityTarget = null;
          st.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }
      } else if (key === 'p') {
        const st = stateRef.current;
        if (st.selectedSquadIds.length > 0) {
          for (const id of st.selectedSquadIds) {
            const sq = st.squads.find((s) => s.id === id);
            if (sq) sq.posture = sq.posture === 'PRONE' ? 'MOBILE' : 'PRONE';
          }
          tacticalAudio.playOrderConfirm();
          setUiTick((t) => t + 1);
        }
      } else if (key === 'r') {
        const st = stateRef.current;
        if (st.selectedSquadIds.length > 0) {
          issueRetreatOrder(st, st.selectedSquadIds);
          tacticalAudio.playOrderConfirm();
          setUiTick((t) => t + 1);
        }
      } else if (key === 'g') {
        const st = stateRef.current;
        const fob = st.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
        if (fob) {
          camTargetRef.current = clampCamToBounds(
            { ...camTargetRef.current, x: fob.x + 140, y: fob.y + 40 },
            st,
            viewportRef.current.w,
            viewportRef.current.h
          );
        }
      } else if (key === 'tab') {
        e.preventDefault();
        const st = stateRef.current;
        const alive = st.squads.filter((s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0);
        if (alive.length > 0) {
          const curIdx = alive.findIndex((s) => s.id === st.selectedSquadIds[0]);
          const nextSq = alive[(curIdx + 1) % alive.length];
          st.selectedSquadIds = [nextSq.id];
          st.selectedBuildingId = null;
          st.activeBuildTarget = null;
          camTargetRef.current = clampCamToBounds(
            { ...camTargetRef.current, x: nextSq.x, y: nextSq.y },
            st,
            viewportRef.current.w,
            viewportRef.current.h
          );
          setUiTick((t) => t + 1);
        }
      } else if (key === 'escape') {
        const st = stateRef.current;
        st.activeAbilityTarget = null;
        st.activeBuildTarget = null;
        st.attackMoveMode = false;
        st.suppressMode = false;
        setUiTick((t) => t + 1);
      } else if (['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'z', 'x', 'c', 'v', 'b', 'q', 'e', 'k', 'n', 'm'].includes(key)) {
        const st = stateRef.current;
        const num = Number(key);
        const isGroupDigit = num >= 1 && num <= 5;
        if (e.ctrlKey || e.metaKey) {
          if (isGroupDigit && st.selectedSquadIds.length > 0) {
            e.preventDefault();
            for (const sq of st.squads) {
              if (sq.controlGroup === num) sq.controlGroup = undefined;
              if (st.selectedSquadIds.includes(sq.id)) sq.controlGroup = num;
            }
            tacticalAudio.playOrderConfirm();
          }
        } else if (st.selectedBuildingId && st.selectedSquadIds.length === 0) {
          const unitType = UNIT_ORDER.find((t) => UNIT_DEFS[t].hotkey.toLowerCase() === key);
          if (unitType && queueUnitProduction(st, st.selectedBuildingId, unitType, 'FRIENDLY')) {
            tacticalAudio.playOrderConfirm();
            setUiTick((t) => t + 1);
          }
        } else if (isGroupDigit) {
          const groupIds = st.squads
            .filter((s) => s.faction === 'FRIENDLY' && s.controlGroup === num && s.soldiers.length > 0)
            .map((s) => s.id);
          if (groupIds.length > 0) {
            st.selectedSquadIds = groupIds;
            st.selectedBuildingId = null;
            st.activeBuildTarget = null;
            setUiTick((t) => t + 1);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current.delete(e.key.toLowerCase());
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Main 60fps simulation & render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let uiTimer = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const st = stateRef.current;
      const cam = cameraRef.current;
      const camTarget = camTargetRef.current;

      // Camera pan via WASD / Arrow keys with smooth exponential easing + edge-locked clamping
      const panSpeed = (520 / camTarget.zoom) * dt;
      const keys = keysPressedRef.current;
      if (keys.has('w') || keys.has('arrowup')) camTarget.y -= panSpeed;
      if (keys.has('s') || keys.has('arrowdown')) camTarget.y += panSpeed;
      if ((keys.has('a') && st.selectedSquadIds.length === 0) || keys.has('arrowleft')) {
        camTarget.x -= panSpeed;
      }
      if (keys.has('d') || keys.has('arrowright')) camTarget.x += panSpeed;

      const vw = viewportRef.current.w;
      const vh = viewportRef.current.h;
      const clampedTarget = clampCamToBounds(camTarget, st, vw, vh);
      camTarget.x = clampedTarget.x;
      camTarget.y = clampedTarget.y;
      camTarget.zoom = clampedTarget.zoom;

      const camLerp = 1 - Math.exp(-18 * dt);
      cam.x += (camTarget.x - cam.x) * camLerp;
      cam.y += (camTarget.y - cam.y) * camLerp;
      cam.zoom += (camTarget.zoom - cam.zoom) * camLerp;
      const clampedCam = clampCamToBounds(cam, st, vw, vh);
      cam.x = clampedCam.x;
      cam.y = clampedCam.y;
      cam.zoom = clampedCam.zoom;

      if (mouseScreenRef.current) {
        hoverWorldRef.current = {
          x: (mouseScreenRef.current.x - vw / 2) / cam.zoom + cam.x,
          y: (mouseScreenRef.current.y - vh / 2) / cam.zoom + cam.y,
        };
      }

      if (!pausedRef.current && st.outcome === 'ONGOING') {
        const steps = speedRef.current;
        for (let i = 0; i < steps; i++) {
          stepSimulation(st, dt);
        }
        if (st.outcome !== 'ONGOING' && !outcomeReportedRef.current) {
          outcomeReportedRef.current = true;
          onBattleEnded(st);
          setUiTick((t) => t + 1);
        }
      }

      // Tactile damped camera shake for nearby heavy detonations
      for (const exp of st.explosions) {
        if (exp.age < 0.14 && exp.radius >= 34 && !seenBlastIdsRef.current.has(exp.id)) {
          seenBlastIdsRef.current.add(exp.id);
          if (exp.kind !== 'SMOKE_POP' && isPointVisibleToFriendly(st, exp.x, exp.y)) {
            const dCam = Math.hypot(exp.x - cam.x, exp.y - cam.y);
            const maxDist = Math.max(vw, vh) / cam.zoom;
            if (dCam < maxDist) {
              const falloff = 1 - dCam / maxDist;
              const impulse = (exp.radius >= 58 ? 4.4 : 2.5) * falloff;
              shakeAmpRef.current = Math.min(6.2, shakeAmpRef.current + impulse);
            }
          }
        }
      }
      if (seenBlastIdsRef.current.size > 160) {
        const activeIds = new Set(st.explosions.map((e) => e.id));
        seenBlastIdsRef.current = activeIds;
      }
      shakeAmpRef.current *= Math.exp(-13 * dt);
      if (shakeAmpRef.current < 0.05) shakeAmpRef.current = 0;

      const shakeWorld = shakeAmpRef.current / Math.max(0.5, cam.zoom);
      const renderCam =
        shakeAmpRef.current > 0
          ? clampCamToBounds(
              {
                x: cam.x + Math.sin(now * 0.047) * shakeWorld,
                y: cam.y + Math.cos(now * 0.053) * shakeWorld,
                zoom: cam.zoom,
              },
              st,
              vw,
              vh
            )
          : cam;

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = dprRef.current;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderBattlefield(
            ctx,
            vw,
            vh,
            st,
            renderCam,
            selectionBoxRef.current,
            hoverWorldRef.current,
            {
              showSectorGrid: settingsRef.current.showSectorGrid,
              showAcousticRipples: settingsRef.current.showAcousticRipples,
            }
          );
        }
      }

      uiTimer += dt;
      if (uiTimer >= 0.1) {
        uiTimer = 0;
        setUiTick((t) => t + 1);
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [onBattleEnded, clampCamToBounds]);

  const issueContextOrderAt = useCallback((world: Vec2, shiftKey = false) => {
    const st = stateRef.current;

    if (st.selectedBuildingId && st.selectedSquadIds.length === 0) {
      const prodB = st.buildings.find(
        (b) =>
          b.id === st.selectedBuildingId &&
          b.faction === 'FRIENDLY' &&
          (b.isCommandBase || (b.kind === 'MOTOR_POOL' && !b.isConstructing))
      );
      if (prodB) {
        prodB.rallyPoint = { x: world.x, y: world.y };
        tacticalAudio.playOrderConfirm();
        setUiTick((t) => t + 1);
      }
      return;
    }

    if (st.selectedSquadIds.length === 0) return;

    const enemy = st.squads.find(
      (sq) =>
        sq.faction === 'HOSTILE' &&
        sq.soldiers.length > 0 &&
        isPointVisibleToFriendly(st, sq.x, sq.y) &&
        Math.hypot(sq.x - world.x, sq.y - world.y) <= getUnitSelectRadius(sq.type)
    );
    if (enemy) {
      issueAttackTargetOrder(st, st.selectedSquadIds, enemy.id);
      tacticalAudio.playOrderConfirm();
      setUiTick((t) => t + 1);
      return;
    }

    const friendlyWorkBuilding = st.buildings.find(
      (b) =>
        b.hp > 0 &&
        b.faction === 'FRIENDLY' &&
        (b.isConstructing || b.hp < b.maxHp) &&
        world.x >= b.x &&
        world.x <= b.x + b.w &&
        world.y >= b.y &&
        world.y <= b.y + b.h
    );
    if (
      friendlyWorkBuilding &&
      issueRepairBuildingOrder(st, st.selectedSquadIds, friendlyWorkBuilding.id)
    ) {
      tacticalAudio.playOrderConfirm();
      setUiTick((t) => t + 1);
      return;
    }

    const building = st.buildings.find(
      (b) =>
        b.hp > 0 &&
        !b.isConstructing &&
        !b.isCommandBase &&
        b.garrisonCapacity > b.garrisonedSquadIds.length &&
        (b.faction === 'NEUTRAL' || b.faction === 'FRIENDLY') &&
        world.x >= b.x &&
        world.x <= b.x + b.w &&
        world.y >= b.y &&
        world.y <= b.y + b.h
    );
    if (building) {
      issueGarrisonOrder(st, st.selectedSquadIds, building.id);
      tacticalAudio.playOrderConfirm();
      setUiTick((t) => t + 1);
      return;
    }

    issueMoveOrder(st, st.selectedSquadIds, world, false, shiftKey);
    tacticalAudio.playOrderConfirm();
    setUiTick((t) => t + 1);
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy);
    const st = stateRef.current;

    if (e.button === 1) {
      e.preventDefault();
      middleDragRef.current = { lastX: e.clientX, lastY: e.clientY };
      return;
    }

    if (e.button === 0) {
      if (st.activeBuildTarget) {
        if (
          issueBuildOrder(
            st,
            st.activeBuildTarget.squadId,
            st.activeBuildTarget.buildingKind,
            world
          )
        ) {
          tacticalAudio.playOrderConfirm();
          st.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }
        return;
      }

      if (st.activeAbilityTarget) {
        triggerSquadAbility(
          st,
          st.activeAbilityTarget.squadId,
          st.activeAbilityTarget.abilityId,
          world
        );
        st.activeAbilityTarget = null;
        setUiTick((t) => t + 1);
        return;
      }

      if (st.attackMoveMode && st.selectedSquadIds.length > 0) {
        issueMoveOrder(st, st.selectedSquadIds, world, true, e.shiftKey);
        tacticalAudio.playOrderConfirm();
        st.attackMoveMode = false;
        setUiTick((t) => t + 1);
        return;
      }

      if (st.suppressMode && st.selectedSquadIds.length > 0) {
        issueSuppressOrder(st, st.selectedSquadIds, world);
        tacticalAudio.playOrderConfirm();
        st.suppressMode = false;
        setUiTick((t) => t + 1);
        return;
      }

      selectionBoxRef.current = { startX: sx, startY: sy, endX: sx, endY: sy };
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    mouseScreenRef.current = { x: sx, y: sy };
    hoverWorldRef.current = screenToWorld(sx, sy);

    if (middleDragRef.current) {
      const dx = e.clientX - middleDragRef.current.lastX;
      const dy = e.clientY - middleDragRef.current.lastY;
      middleDragRef.current = { lastX: e.clientX, lastY: e.clientY };
      const st = stateRef.current;
      const cam = cameraRef.current;
      const clamped = clampCamToBounds(
        { ...cam, x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom },
        st,
        viewportRef.current.w,
        viewportRef.current.h
      );
      cam.x = clamped.x;
      cam.y = clamped.y;
      camTargetRef.current.x = clamped.x;
      camTargetRef.current.y = clamped.y;
      return;
    }

    if (selectionBoxRef.current) {
      selectionBoxRef.current.endX = sx;
      selectionBoxRef.current.endY = sy;
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 1) {
      middleDragRef.current = null;
      return;
    }

    if (e.button === 0 && selectionBoxRef.current) {
      const box = selectionBoxRef.current;
      selectionBoxRef.current = null;
      const st = stateRef.current;

      const dragDist = Math.hypot(box.endX - box.startX, box.endY - box.startY);
      if (dragDist < 8) {
        const world = screenToWorld(box.endX, box.endY);
        const clickedSquad = st.squads.find(
          (sq) =>
            sq.faction === 'FRIENDLY' &&
            sq.soldiers.length > 0 &&
            Math.hypot(sq.x - world.x, sq.y - world.y) <= getUnitSelectRadius(sq.type)
        );
        if (clickedSquad) {
          if (e.shiftKey) {
            st.selectedSquadIds = st.selectedSquadIds.includes(clickedSquad.id)
              ? st.selectedSquadIds.filter((id) => id !== clickedSquad.id)
              : [...st.selectedSquadIds, clickedSquad.id];
          } else {
            st.selectedSquadIds = [clickedSquad.id];
          }
          st.selectedBuildingId = null;
        } else {
          const clickedBuilding = st.buildings.find(
            (b) =>
              b.faction === 'FRIENDLY' &&
              b.hp > 0 &&
              world.x >= b.x &&
              world.x <= b.x + b.w &&
              world.y >= b.y &&
              world.y <= b.y + b.h
          );
          if (clickedBuilding) {
            if (clickedBuilding.garrisonedSquadIds.length > 0) {
              st.selectedSquadIds = [...clickedBuilding.garrisonedSquadIds];
              st.selectedBuildingId = null;
            } else {
              st.selectedBuildingId = clickedBuilding.id;
              st.selectedSquadIds = [];
            }
          } else {
            st.selectedSquadIds = [];
            st.selectedBuildingId = null;
          }
        }
      } else {
        const w1 = screenToWorld(Math.min(box.startX, box.endX), Math.min(box.startY, box.endY));
        const w2 = screenToWorld(Math.max(box.startX, box.endX), Math.max(box.startY, box.endY));
        const matched = st.squads
          .filter(
            (sq) =>
              sq.faction === 'FRIENDLY' &&
              sq.soldiers.length > 0 &&
              !sq.garrisonBuildingId &&
              sq.x >= w1.x &&
              sq.x <= w2.x &&
              sq.y >= w1.y &&
              sq.y <= w2.y
          )
          .map((sq) => sq.id);
        st.selectedSquadIds = matched;
        if (matched.length > 0) st.selectedBuildingId = null;
      }
      setUiTick((t) => t + 1);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    const st = stateRef.current;

    if (st.activeAbilityTarget || st.activeBuildTarget || st.attackMoveMode || st.suppressMode) {
      st.activeAbilityTarget = null;
      st.activeBuildTarget = null;
      st.attackMoveMode = false;
      st.suppressMode = false;
      setUiTick((t) => t + 1);
      return;
    }

    issueContextOrderAt(world, e.shiftKey);
  };

  // Touch Handlers (Mobile & Tablet)
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      touchStateRef.current = {
        mode: 'PINCH',
        startX: 0,
        startY: 0,
        lastX: (t0.clientX + t1.clientX) / 2,
        lastY: (t0.clientY + t1.clientY) / 2,
        moved: true,
        pinchDist: dist,
      };
      selectionBoxRef.current = null;
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const sx = t.clientX - rect.left;
      const sy = t.clientY - rect.top;
      touchStateRef.current = {
        mode: 'SINGLE',
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
        pinchDist: 0,
      };
      if (touchBoxModeRef.current) {
        selectionBoxRef.current = { startX: sx, startY: sy, endX: sx, endY: sy };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const st = stateRef.current;
    const cam = cameraRef.current;

    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const prev = touchStateRef.current;
      if (prev.mode === 'PINCH' && prev.pinchDist > 10) {
        const scale = dist / prev.pinchDist;
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
        const vw = viewportRef.current.w;
        const vh = viewportRef.current.h;
        const worldMidX = (midX - vw / 2) / cam.zoom + cam.x;
        const worldMidY = (midY - vh / 2) / cam.zoom + cam.y;
        const temp = clampCamToBounds({ ...cam, zoom: cam.zoom * scale }, st, vw, vh);
        const clamped = clampCamToBounds(
          {
            x: worldMidX - (midX - vw / 2) / temp.zoom,
            y: worldMidY - (midY - vh / 2) / temp.zoom,
            zoom: temp.zoom,
          },
          st,
          vw,
          vh
        );
        cam.x = clamped.x;
        cam.y = clamped.y;
        cam.zoom = clamped.zoom;
        camTargetRef.current = { ...clamped };
      }
      prev.mode = 'PINCH';
      prev.pinchDist = dist;
      prev.moved = true;
      return;
    }

    if (e.touches.length === 1 && touchStateRef.current.mode === 'SINGLE') {
      const t = e.touches[0];
      const sx = t.clientX - rect.left;
      const sy = t.clientY - rect.top;
      const prev = touchStateRef.current;
      const distFromStart = Math.hypot(sx - prev.startX, sy - prev.startY);
      if (distFromStart > 10) {
        prev.moved = true;
      }

      if (touchBoxModeRef.current && selectionBoxRef.current) {
        selectionBoxRef.current.endX = sx;
        selectionBoxRef.current.endY = sy;
      } else if (prev.moved) {
        const dx = sx - prev.lastX;
        const dy = sy - prev.lastY;
        const clamped = clampCamToBounds(
          { ...cam, x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom },
          st,
          viewportRef.current.w,
          viewportRef.current.h
        );
        cam.x = clamped.x;
        cam.y = clamped.y;
        camTargetRef.current.x = clamped.x;
        camTargetRef.current.y = clamped.y;
      }
      prev.lastX = sx;
      prev.lastY = sy;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const st = stateRef.current;
    const prev = touchStateRef.current;

    if (touchBoxModeRef.current && selectionBoxRef.current) {
      const box = selectionBoxRef.current;
      selectionBoxRef.current = null;
      const dragDist = Math.hypot(box.endX - box.startX, box.endY - box.startY);
      if (dragDist >= 12) {
        const w1 = screenToWorld(Math.min(box.startX, box.endX), Math.min(box.startY, box.endY));
        const w2 = screenToWorld(Math.max(box.startX, box.endX), Math.max(box.startY, box.endY));
        const matched = st.squads
          .filter(
            (sq) =>
              sq.faction === 'FRIENDLY' &&
              sq.soldiers.length > 0 &&
              !sq.garrisonBuildingId &&
              sq.x >= w1.x &&
              sq.x <= w2.x &&
              sq.y >= w1.y &&
              sq.y <= w2.y
          )
          .map((sq) => sq.id);
        st.selectedSquadIds = matched;
        if (matched.length > 0) st.selectedBuildingId = null;
        setTouchBoxMode(false);
        setUiTick((t) => t + 1);
        touchStateRef.current.mode = 'NONE';
        return;
      }
    }

    if (prev.mode === 'SINGLE' && !prev.moved && e.touches.length === 0) {
      const world = screenToWorld(prev.lastX, prev.lastY);

      if (st.activeBuildTarget) {
        if (
          issueBuildOrder(
            st,
            st.activeBuildTarget.squadId,
            st.activeBuildTarget.buildingKind,
            world
          )
        ) {
          tacticalAudio.playOrderConfirm();
          st.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }
        touchStateRef.current.mode = 'NONE';
        return;
      }

      if (st.activeAbilityTarget) {
        triggerSquadAbility(
          st,
          st.activeAbilityTarget.squadId,
          st.activeAbilityTarget.abilityId,
          world
        );
        st.activeAbilityTarget = null;
        setUiTick((t) => t + 1);
        touchStateRef.current.mode = 'NONE';
        return;
      }

      if (st.attackMoveMode && st.selectedSquadIds.length > 0) {
        issueMoveOrder(st, st.selectedSquadIds, world, true, false);
        tacticalAudio.playOrderConfirm();
        st.attackMoveMode = false;
        setUiTick((t) => t + 1);
        touchStateRef.current.mode = 'NONE';
        return;
      }

      if (st.suppressMode && st.selectedSquadIds.length > 0) {
        issueSuppressOrder(st, st.selectedSquadIds, world);
        tacticalAudio.playOrderConfirm();
        st.suppressMode = false;
        setUiTick((t) => t + 1);
        touchStateRef.current.mode = 'NONE';
        return;
      }

      const tappedSquad = st.squads.find(
        (sq) =>
          sq.faction === 'FRIENDLY' &&
          sq.soldiers.length > 0 &&
          Math.hypot(sq.x - world.x, sq.y - world.y) <= getUnitSelectRadius(sq.type) + 6
      );
      if (tappedSquad) {
        st.selectedSquadIds = [tappedSquad.id];
        st.selectedBuildingId = null;
        setUiTick((t) => t + 1);
      } else {
        const tappedBuilding = st.buildings.find(
          (b) =>
            b.faction === 'FRIENDLY' &&
            b.hp > 0 &&
            world.x >= b.x &&
            world.x <= b.x + b.w &&
            world.y >= b.y &&
            world.y <= b.y + b.h
        );
        if (tappedBuilding) {
          if (tappedBuilding.garrisonedSquadIds.length > 0) {
            st.selectedSquadIds = [...tappedBuilding.garrisonedSquadIds];
            st.selectedBuildingId = null;
          } else {
            st.selectedBuildingId = tappedBuilding.id;
            st.selectedSquadIds = [];
          }
          setUiTick((t) => t + 1);
        } else if (
          settingsRef.current.touchOneTapOrders &&
          (st.selectedSquadIds.length > 0 || st.selectedBuildingId)
        ) {
          issueContextOrderAt(world, false);
        } else {
          st.selectedSquadIds = [];
          st.selectedBuildingId = null;
          setUiTick((t) => t + 1);
        }
      }
    }

    if (e.touches.length === 0) {
      touchStateRef.current.mode = 'NONE';
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const vw = viewportRef.current.w;
    const vh = viewportRef.current.h;
    const cur = camTargetRef.current;
    const worldBeforeX = (sx - vw / 2) / cur.zoom + cur.x;
    const worldBeforeY = (sy - vh / 2) / cur.zoom + cur.y;
    const factor = e.deltaY > 0 ? 0.9 : 1.11;
    const nextZoomed = clampCamToBounds(
      { ...cur, zoom: cur.zoom * factor },
      stateRef.current,
      vw,
      vh
    );
    camTargetRef.current = clampCamToBounds(
      {
        x: worldBeforeX - (sx - vw / 2) / nextZoomed.zoom,
        y: worldBeforeY - (sy - vh / 2) / nextZoomed.zoom,
        zoom: nextZoomed.zoom,
      },
      stateRef.current,
      vw,
      vh
    );
    setUiTick((t) => t + 1);
  };

  const handleAdjustZoom = (factor: number) => {
    camTargetRef.current = clampCamToBounds(
      { ...camTargetRef.current, zoom: camTargetRef.current.zoom * factor },
      stateRef.current,
      viewportRef.current.w,
      viewportRef.current.h
    );
    setUiTick((t) => t + 1);
  };

  const handleToggleFullscreen = () => {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleCenterFob = () => {
    const st = stateRef.current;
    const fob = st.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
    if (fob) {
      camTargetRef.current = clampCamToBounds(
        { ...camTargetRef.current, x: fob.x + 140, y: fob.y + 40 },
        st,
        viewportRef.current.w,
        viewportRef.current.h
      );
      st.selectedBuildingId = fob.id;
      st.selectedSquadIds = [];
      st.activeBuildTarget = null;
      setUiTick((t) => t + 1);
    }
  };

  const handleSelectAllForces = () => {
    const st = stateRef.current;
    const ids = st.squads
      .filter((s) => s.faction === 'FRIENDLY' && s.soldiers.length > 0 && !s.garrisonBuildingId)
      .map((s) => s.id);
    if (ids.length > 0) {
      st.selectedSquadIds = ids;
      st.selectedBuildingId = null;
      st.activeBuildTarget = null;
      setUiTick((t) => t + 1);
    }
  };

  const handleSelectFob = () => {
    const st = stateRef.current;
    const fob = st.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
    if (fob) {
      st.selectedBuildingId = fob.id;
      st.selectedSquadIds = [];
      st.activeBuildTarget = null;
      setUiTick((t) => t + 1);
    }
  };

  const handleQueueUnit = (unitType: UnitType) => {
    const st = stateRef.current;
    const selBld = st.selectedBuildingId
      ? st.buildings.find(
          (b) =>
            b.id === st.selectedBuildingId &&
            b.faction === 'FRIENDLY' &&
            b.hp > 0 &&
            !b.isConstructing &&
            (b.isCommandBase || (b.kind === 'MOTOR_POOL' && UNIT_DEFS[unitType].category === 'VEHICLE'))
        )
      : null;
    const targetBld =
      selBld ?? st.buildings.find((b) => b.faction === 'FRIENDLY' && b.isCommandBase && b.hp > 0);
    if (!targetBld) return;
    if (queueUnitProduction(st, targetBld.id, unitType, 'FRIENDLY')) {
      tacticalAudio.playOrderConfirm();
      setUiTick((t) => t + 1);
    }
  };

  const handleTriggerAbility = (squadId: string, abilityId: AbilityId) => {
    const st = stateRef.current;
    const ab = ABILITY_DEFS[abilityId];
    st.activeBuildTarget = null;
    if (!ab.requiresTarget) {
      if (triggerSquadAbility(st, squadId, abilityId)) {
        setUiTick((t) => t + 1);
      }
    } else {
      st.activeAbilityTarget =
        st.activeAbilityTarget?.squadId === squadId &&
        st.activeAbilityTarget?.abilityId === abilityId
          ? null
          : { squadId, abilityId };
      st.attackMoveMode = false;
      st.suppressMode = false;
      setUiTick((t) => t + 1);
    }
  };

  const handleSelectBuildTarget = (squadId: string, buildingKind: BuildableKind) => {
    const st = stateRef.current;
    st.activeAbilityTarget = null;
    st.attackMoveMode = false;
    st.suppressMode = false;
    st.activeBuildTarget =
      st.activeBuildTarget?.squadId === squadId &&
      st.activeBuildTarget?.buildingKind === buildingKind
        ? null
        : { squadId, buildingKind };
    setUiTick((t) => t + 1);
  };

  const state = stateRef.current;

  return (
    <div className="fixed inset-0 w-full h-[100dvh] flex flex-col bg-[#111615] overflow-hidden">
      <TopHud
        state={state}
        paused={paused}
        gameSpeed={gameSpeed}
        muted={muted}
        onTogglePause={() => {
          pausedRef.current = !pausedRef.current;
          setPaused(pausedRef.current);
        }}
        onToggleSpeed={() => {
          const next = speedRef.current === 1 ? 2 : 1;
          speedRef.current = next;
          setGameSpeed(next);
        }}
        onToggleMute={onToggleMute}
        onOpenManual={onOpenManual}
        onExit={onExit}
      />

      {/* Interactive Battlefield Canvas (Full-Screen Edge-to-Edge) */}
      <div ref={containerRef} className="relative flex-1 w-full min-h-0 overflow-hidden bg-[#111615]">
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            mouseScreenRef.current = null;
          }}
          onContextMenu={handleContextMenu}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onWheel={handleWheel}
          className={`block w-full h-full touch-none ${
            state.activeAbilityTarget || state.activeBuildTarget || state.attackMoveMode || state.suppressMode || touchBoxMode
              ? 'cursor-crosshair'
              : 'cursor-default'
          }`}
        />

        {/* Compact Camera, Fullscreen & Touch Assist Controls */}
        <div className="absolute top-3 right-3 flex flex-col gap-1.5 z-20">
          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
            className="w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 hover:bg-[#232C29] border border-white/15 rounded text-white transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => handleAdjustZoom(1.18)}
            aria-label="Zoom in"
            className="w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 hover:bg-[#232C29] border border-white/15 rounded text-white transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleAdjustZoom(0.85)}
            aria-label="Zoom out"
            className="w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 hover:bg-[#232C29] border border-white/15 rounded text-white transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleCenterFob}
            aria-label="Center on base"
            title="Center on Base (G)"
            className="w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 hover:bg-[#232C29] border border-white/15 rounded text-[#60A5FA] transition-colors cursor-pointer"
          >
            <Compass className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleSelectAllForces}
            aria-label="Select all units"
            title="Select All Forces"
            className="w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 hover:bg-[#232C29] border border-white/15 rounded text-[#10B981] transition-colors cursor-pointer"
          >
            <Users className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setTouchBoxMode((v) => !v)}
            aria-label="Toggle multi-select drag box"
            title="Multi-Select Box"
            className={`lg:hidden w-10 h-10 flex items-center justify-center border rounded transition-colors cursor-pointer ${
              touchBoxMode
                ? 'bg-[#3B82F6] border-[#60A5FA] text-white'
                : 'bg-[#161C1A]/90 border-white/15 text-[#CBD5E1]'
            }`}
          >
            <BoxSelect className="w-4 h-4" />
          </button>
          {(state.selectedSquadIds.length > 0 || state.selectedBuildingId) && (
            <button
              type="button"
              onClick={() => {
                state.selectedSquadIds = [];
                state.selectedBuildingId = null;
                setUiTick((t) => t + 1);
              }}
              aria-label="Clear selection"
              title="Clear Selection"
              className="lg:hidden w-10 h-10 flex items-center justify-center bg-[#161C1A]/90 border border-white/15 rounded text-[#CBD5E1] cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
            </button>
          )}
        </div>

        {paused && state.outcome === 'ONGOING' && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-4 py-1.5 bg-[#1A211F]/95 border border-[#F59E0B]/60 rounded text-xs font-mono-tabular font-semibold text-[#FBBF24] whitespace-nowrap">
            TACTICAL PAUSE
          </div>
        )}
      </div>

      <CommandDeck
        state={state}
        camera={cameraRef.current}
        viewportSize={viewportSize}
        onPanCamera={(pos) => {
          camTargetRef.current = clampCamToBounds(
            { ...camTargetRef.current, x: pos.x, y: pos.y },
            state,
            viewportRef.current.w,
            viewportRef.current.h
          );
        }}
        onSelectFob={handleSelectFob}
        onSelectSquad={(squadId) => {
          state.selectedSquadIds = [squadId];
          state.selectedBuildingId = null;
          setUiTick((t) => t + 1);
        }}
        onQueueUnit={handleQueueUnit}
        onTriggerAbility={handleTriggerAbility}
        onSelectBuildTarget={handleSelectBuildTarget}
        onToggleStance={(squadId) => {
          const sq = state.squads.find((s) => s.id === squadId);
          if (sq) {
            sq.stance = sq.stance === 'HOLD_FIRE' ? 'STANDARD' : 'HOLD_FIRE';
            setUiTick((t) => t + 1);
          }
        }}
        onTogglePosture={(squadId) => {
          const sq = state.squads.find((s) => s.id === squadId);
          if (sq) {
            sq.posture = sq.posture === 'PRONE' ? 'MOBILE' : 'PRONE';
            tacticalAudio.playOrderConfirm();
            setUiTick((t) => t + 1);
          }
        }}
        onEjectGarrison={(squadId) => {
          const sq = state.squads.find((s) => s.id === squadId);
          if (sq) {
            ejectSquadFromBuilding(state, sq);
            tacticalAudio.playOrderConfirm();
            setUiTick((t) => t + 1);
          }
        }}
        onRetreat={(squadIds) => {
          issueRetreatOrder(state, squadIds);
          tacticalAudio.playOrderConfirm();
          setUiTick((t) => t + 1);
        }}
        onToggleAttackMove={() => {
          state.attackMoveMode = !state.attackMoveMode;
          state.suppressMode = false;
          state.activeAbilityTarget = null;
          state.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }}
        onToggleSuppressMode={() => {
          state.suppressMode = !state.suppressMode;
          state.attackMoveMode = false;
          state.activeAbilityTarget = null;
          state.activeBuildTarget = null;
          setUiTick((t) => t + 1);
        }}
      />

      {state.outcome !== 'ONGOING' && (
        <AfterActionModal
          state={state}
          rankedDelta={rankedFeedback?.delta ?? null}
          newRankTitle={rankedFeedback?.newRankTitle ?? null}
          newElo={rankedFeedback?.newElo ?? null}
          onPlayAgain={resetBattle}
          onReturnMenu={onExit}
        />
      )}
    </div>
  );
};
