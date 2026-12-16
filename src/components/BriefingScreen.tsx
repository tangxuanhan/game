import React from 'react';
import { ArrowLeft, CheckSquare, Play, Users } from 'lucide-react';
import { UNIT_DEFS } from '../game/constants';
import { SCENARIOS } from '../game/maps';

interface BriefingScreenProps {
  scenarioId: string;
  onDeploy: () => void;
  onBack: () => void;
}

export const BriefingScreen: React.FC<BriefingScreenProps> = ({
  scenarioId,
  onDeploy,
  onBack,
}) => {
  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];

  const unitCounts = scenario.playerStartUnits.reduce<Record<string, number>>((acc, u) => {
    acc[u.type] = (acc[u.type] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-[#111615] text-[#E6ECEA] flex flex-col justify-center px-4 sm:px-6 py-6 sm:py-10">
      <div className="max-w-5xl w-full mx-auto bg-[#1A211F] border border-white/10 rounded-md overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Recon Visual */}
          <div className="lg:col-span-5 relative min-h-52 sm:min-h-64 bg-[#232C29]">
            <img
              src={scenario.imagePath}
              alt={scenario.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#1A211F] via-transparent to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#1A211F]/80" />
          </div>

          {/* Operational Briefing */}
          <div className="lg:col-span-7 p-5 sm:p-8 flex flex-col justify-between space-y-6">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-[#94A3B8]">
                <span>{scenario.year}</span>
                <span aria-hidden="true">·</span>
                <span>{scenario.location}</span>
                <span aria-hidden="true">·</span>
                <span>AI: {scenario.difficulty}</span>
              </div>

              <h1 className="mt-2 font-display text-3xl md:text-4xl font-bold text-white">
                {scenario.title}
              </h1>

              <p className="mt-4 text-sm text-[#CBD5E1] leading-relaxed">
                {scenario.briefingParagraph}
              </p>

              {/* Objectives */}
              <div className="mt-6 pt-5 border-t border-white/10">
                <h2 className="text-xs font-semibold tracking-wide text-[#94A3B8] mb-3 flex items-center gap-2">
                  <CheckSquare className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span>Primary Mission Objectives</span>
                </h2>
                <ul className="space-y-2 text-sm text-[#E6ECEA]">
                  {scenario.objectives.map((obj, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="font-mono-tabular text-xs text-[#F59E0B] mt-0.5">
                        0{idx + 1}.
                      </span>
                      <span>{obj}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Starting Forces */}
              <div className="mt-6 pt-5 border-t border-white/10">
                <h2 className="text-xs font-semibold tracking-wide text-[#94A3B8] mb-3 flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[#3B82F6]" />
                  <span>Initial Deployment Roster</span>
                </h2>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-mono-tabular text-[#CBD5E1]">
                  {Object.entries(unitCounts).map(([type, count]) => (
                    <span key={type}>
                      {count}× {UNIT_DEFS[type as keyof typeof UNIT_DEFS].name}
                    </span>
                  ))}
                  <span className="text-[#94A3B8]">
                    · {scenario.startingManpower} MP · {scenario.startingMunitions} MUN
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#141A18] hover:bg-[#232C29] border border-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                onClick={onDeploy}
                className="min-h-[44px] flex items-center gap-2 px-6 py-2.5 text-sm font-medium bg-[#3B82F6] hover:bg-[#2563EB] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>Deploy Forces</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
