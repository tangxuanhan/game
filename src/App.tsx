import { useCallback, useEffect, useState } from 'react';
import { BattlefieldView } from './components/BattlefieldView';
import { BriefingScreen } from './components/BriefingScreen';
import { FieldManualModal } from './components/FieldManualModal';
import { TitleScreen } from './components/TitleScreen';
import { computeTacticalRating } from './components/AfterActionModal';
import { tacticalAudio } from './game/audio';
import { MAPS } from './game/maps';
import {
  computeRankedDelta,
  getRankTier,
  loadPersistence,
  resetPersistence,
  savePersistence,
} from './game/storage';
import {
  BattleState,
  FactionFlagConfig,
  GameScreen,
  PersistenceData,
  SkirmishConfig,
  UserSettings,
} from './game/types';

export default function App() {
  const [screen, setScreen] = useState<GameScreen>('TITLE_MENU');
  const [persistence, setPersistence] = useState<PersistenceData>(() => loadPersistence());
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('op_crossroads');
  const [activeMode, setActiveMode] = useState<'SCENARIO' | 'SKIRMISH'>('SCENARIO');
  const [skirmishConfig, setSkirmishConfig] = useState<SkirmishConfig>({
    mapId: 'URBAN_CROSSROADS',
    difficulty: 'VETERAN',
    startingResources: 'STANDARD',
  });
  const [showManual, setShowManual] = useState(false);
  const [rankedFeedback, setRankedFeedback] = useState<{
    delta: number;
    newRankTitle: string;
    newElo: number;
  } | null>(null);

  useEffect(() => {
    tacticalAudio.setMuted(persistence.muted);
    tacticalAudio.setVolume(persistence.settings.masterVolume);
  }, [persistence.muted, persistence.settings.masterVolume]);

  const handleToggleMute = useCallback(() => {
    setPersistence((prev) => {
      const next = { ...prev, muted: !prev.muted };
      savePersistence(next);
      return next;
    });
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<UserSettings>) => {
    setPersistence((prev) => {
      const next: PersistenceData = {
        ...prev,
        settings: { ...prev.settings, ...partial },
      };
      savePersistence(next);
      return next;
    });
  }, []);

  const handleUpdateFlag = useCallback((nextFlag: FactionFlagConfig) => {
    setPersistence((prev) => {
      const next: PersistenceData = {
        ...prev,
        playerFlag: nextFlag,
      };
      savePersistence(next);
      return next;
    });
  }, []);

  const handleResetProgress = useCallback(() => {
    const fresh = resetPersistence();
    setPersistence(fresh);
  }, []);

  const handleBattleEnded = useCallback((finalState: BattleState) => {
    let feedback: { delta: number; newRankTitle: string; newElo: number } | null = null;

    setPersistence((prev) => {
      const next: PersistenceData = {
        ...prev,
        completedScenarios: { ...prev.completedScenarios },
        ranked: {
          ...prev.ranked,
          recentMatches: [...prev.ranked.recentMatches],
        },
      };

      if (finalState.mode === 'SCENARIO' && finalState.scenarioId) {
        if (finalState.outcome === 'VICTORY') {
          const rating = computeTacticalRating(finalState);
          const existing = next.completedScenarios[finalState.scenarioId];
          const rankOrder = { S: 3, A: 2, B: 1 };
          if (
            !existing ||
            rankOrder[rating] > rankOrder[existing.rating] ||
            finalState.stats.elapsedSeconds < existing.bestTimeSeconds
          ) {
            next.completedScenarios[finalState.scenarioId] = {
              rating:
                existing && rankOrder[existing.rating] > rankOrder[rating]
                  ? existing.rating
                  : rating,
              bestTimeSeconds: existing
                ? Math.min(existing.bestTimeSeconds, Math.round(finalState.stats.elapsedSeconds))
                : Math.round(finalState.stats.elapsedSeconds),
            };
          }
        }
      } else if (finalState.mode === 'SKIRMISH' && finalState.isRanked) {
        if (finalState.outcome === 'VICTORY' || finalState.outcome === 'DEFEAT') {
          const delta = computeRankedDelta(
            next.ranked.elo,
            finalState.difficulty,
            finalState.outcome,
            finalState.stats.elapsedSeconds
          );
          const newElo = Math.max(600, next.ranked.elo + delta);
          next.ranked.elo = newElo;
          next.ranked.bestElo = Math.max(next.ranked.bestElo, newElo);
          if (finalState.outcome === 'VICTORY') {
            next.ranked.wins += 1;
            next.ranked.streak += 1;
          } else {
            next.ranked.losses += 1;
            next.ranked.streak = 0;
          }
          const mapName = MAPS[finalState.mapId]?.name ?? finalState.mapId;
          next.ranked.recentMatches = [
            {
              id: `rm_${Date.now()}`,
              mapName,
              difficulty: finalState.difficulty,
              result: finalState.outcome,
              eloDelta: delta,
              durationSec: Math.round(finalState.stats.elapsedSeconds),
            },
            ...next.ranked.recentMatches,
          ].slice(0, 8);

          feedback = {
            delta,
            newRankTitle: getRankTier(newElo).title,
            newElo,
          };
        }
      } else if (finalState.mode === 'SKIRMISH') {
        if (finalState.outcome === 'VICTORY') next.skirmishWins += 1;
        else if (finalState.outcome === 'DEFEAT') next.skirmishLosses += 1;
      }

      savePersistence(next);
      return next;
    });

    if (feedback) {
      setRankedFeedback(feedback);
    }
  }, []);

  return (
    <>
      {screen === 'TITLE_MENU' && (
        <TitleScreen
          persistence={persistence}
          onSelectScenario={(scenarioId) => {
            setRankedFeedback(null);
            setSelectedScenarioId(scenarioId);
            setActiveMode('SCENARIO');
            setScreen('BRIEFING');
          }}
          onStartSkirmish={(config) => {
            setRankedFeedback(null);
            setSkirmishConfig(config);
            setActiveMode('SKIRMISH');
            setScreen('PLAYING');
          }}
          onUpdateSettings={handleUpdateSettings}
          onUpdateFlag={handleUpdateFlag}
          onToggleMute={handleToggleMute}
          onResetProgress={handleResetProgress}
        />
      )}

      {screen === 'BRIEFING' && (
        <BriefingScreen
          scenarioId={selectedScenarioId}
          onDeploy={() => setScreen('PLAYING')}
          onBack={() => setScreen('TITLE_MENU')}
        />
      )}

      {screen === 'PLAYING' && (
        <BattlefieldView
          mode={activeMode}
          scenarioId={activeMode === 'SCENARIO' ? selectedScenarioId : undefined}
          skirmishConfig={activeMode === 'SKIRMISH' ? skirmishConfig : undefined}
          playerFlag={persistence.playerFlag}
          muted={persistence.muted}
          settings={persistence.settings}
          rankedFeedback={rankedFeedback}
          onClearRankedFeedback={() => setRankedFeedback(null)}
          onToggleMute={handleToggleMute}
          onOpenManual={() => setShowManual(true)}
          onBattleEnded={handleBattleEnded}
          onExit={() => {
            setRankedFeedback(null);
            setScreen('TITLE_MENU');
          }}
        />
      )}

      {showManual && <FieldManualModal onClose={() => setShowManual(false)} />}
    </>
  );
}
