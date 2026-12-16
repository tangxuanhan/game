import React, { useEffect, useRef, useState } from 'react';
import { Check, Flag, Shuffle, X } from 'lucide-react';
import { drawFlagpoleWithClothFlag } from '../game/renderer';
import { FLAG_PRESETS } from '../game/storage';
import { FactionFlagConfig, FlagEmblem, FlagLayout } from '../game/types';

interface FactionFlagSvgProps {
  flag: FactionFlagConfig;
  className?: string;
}

const LAYOUT_OPTIONS: { id: FlagLayout; label: string }[] = [
  { id: 'HORIZONTAL_BICOLOR', label: 'Bicolor' },
  { id: 'VERTICAL_TRICOLOR', label: 'V-Tricolor' },
  { id: 'HORIZONTAL_TRICOLOR', label: 'H-Tricolor' },
  { id: 'NORDIC_CROSS', label: 'Cross' },
  { id: 'CANTON', label: 'Canton' },
  { id: 'DIAGONAL', label: 'Diagonal' },
  { id: 'CHEVRON', label: 'Chevron' },
];

const EMBLEM_OPTIONS: { id: FlagEmblem; label: string }[] = [
  { id: 'NONE', label: 'None' },
  { id: 'STAR', label: 'Star' },
  { id: 'EAGLE_WINGS', label: 'Wings' },
  { id: 'SHIELD', label: 'Shield' },
  { id: 'CROSSHAIRS', label: 'Optic' },
  { id: 'SWORDS', label: 'Blades' },
  { id: 'CHEVRONS', label: 'Chevrons' },
  { id: 'LAUREL', label: 'Laurel' },
  { id: 'SUNBURST', label: 'Sunburst' },
  { id: 'CRESCENT', label: 'Crescent' },
];

const TACTICAL_SWATCHES = [
  '#1E3A8A',
  '#0F172A',
  '#365314',
  '#7F1D1D',
  '#92400E',
  '#065F46',
  '#3B82F6',
  '#EF4444',
  '#F59E0B',
  '#F8FAFC',
];

function renderSvgEmblem(emblem: FlagEmblem, cx: number, cy: number, r: number, color: string) {
  if (emblem === 'NONE') return null;

  if (emblem === 'STAR') {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.42;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`);
    }
    return <polygon points={pts.join(' ')} fill={color} />;
  }

  if (emblem === 'EAGLE_WINGS') {
    const d = [
      `M ${cx} ${cy - r * 0.7}`,
      `L ${cx + r * 0.25} ${cy - r * 0.2}`,
      `L ${cx + r * 1.15} ${cy - r * 0.55}`,
      `L ${cx + r * 0.85} ${cy + r * 0.2}`,
      `L ${cx + r * 0.25} ${cy + r * 0.25}`,
      `L ${cx} ${cy + r * 0.85}`,
      `L ${cx - r * 0.25} ${cy + r * 0.25}`,
      `L ${cx - r * 0.85} ${cy + r * 0.2}`,
      `L ${cx - r * 1.15} ${cy - r * 0.55}`,
      `L ${cx - r * 0.25} ${cy - r * 0.2}`,
      'Z',
    ].join(' ');
    return <path d={d} fill={color} />;
  }

  if (emblem === 'SHIELD') {
    const d = `M ${cx - r * 0.72} ${cy - r * 0.82} H ${cx + r * 0.72} V ${cy + r * 0.05} Q ${cx} ${cy + r * 0.95} ${cx} ${cy + r * 0.95} Q ${cx} ${cy + r * 0.95} ${cx - r * 0.72} ${cy + r * 0.05} Z`;
    return <path d={d} fill={color} />;
  }

  if (emblem === 'CROSSHAIRS') {
    const sw = Math.max(1.5, r * 0.16);
    return (
      <g stroke={color} strokeWidth={sw} strokeLinecap="round" fill="none">
        <circle cx={cx} cy={cy} r={r * 0.68} />
        <line x1={cx - r} y1={cy} x2={cx - r * 0.32} y2={cy} />
        <line x1={cx + r * 0.32} y1={cy} x2={cx + r} y2={cy} />
        <line x1={cx} y1={cy - r} x2={cx} y2={cy - r * 0.32} />
        <line x1={cx} y1={cy + r * 0.32} x2={cx} y2={cy + r} />
        <circle cx={cx} cy={cy} r={r * 0.16} fill={color} stroke="none" />
      </g>
    );
  }

  if (emblem === 'SWORDS') {
    const sw = Math.max(1.6, r * 0.18);
    return (
      <g stroke={color} strokeWidth={sw} strokeLinecap="round">
        <line x1={cx - r * 0.78} y1={cy + r * 0.78} x2={cx + r * 0.78} y2={cy - r * 0.78} />
        <line x1={cx + r * 0.78} y1={cy + r * 0.78} x2={cx - r * 0.78} y2={cy - r * 0.78} />
        <line x1={cx - r * 0.78} y1={cy + r * 0.35} x2={cx - r * 0.35} y2={cy + r * 0.78} />
        <line x1={cx + r * 0.78} y1={cy + r * 0.35} x2={cx + r * 0.35} y2={cy + r * 0.78} />
      </g>
    );
  }

  if (emblem === 'CHEVRONS') {
    const sw = Math.max(1.8, r * 0.22);
    return (
      <g stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {[-r * 0.35, r * 0.12, r * 0.58].map((yOff, i) => (
          <polyline
            key={i}
            points={`${cx - r * 0.72},${cy + yOff + r * 0.22} ${cx},${cy + yOff - r * 0.32} ${cx + r * 0.72},${cy + yOff + r * 0.22}`}
          />
        ))}
      </g>
    );
  }

  if (emblem === 'LAUREL') {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r * 0.42 : r * 0.18;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`);
    }
    const arcR = r * 0.78;
    return (
      <g>
        <circle
          cx={cx}
          cy={cy}
          r={arcR}
          fill="none"
          stroke={color}
          strokeWidth={Math.max(1.5, r * 0.16)}
          strokeDasharray={`${(arcR * 2.2).toFixed(1)} ${(arcR * 0.9).toFixed(1)}`}
        />
        <polygon points={pts.join(' ')} fill={color} />
      </g>
    );
  }

  if (emblem === 'SUNBURST') {
    const pts: string[] = [];
    for (let i = 0; i < 16; i++) {
      const rad = i % 2 === 0 ? r : r * 0.48;
      const a = (i * Math.PI) / 8;
      pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`);
    }
    return <polygon points={pts.join(' ')} fill={color} />;
  }

  // CRESCENT
  const maskId = `crescent_${Math.round(cx)}_${Math.round(cy)}_${Math.round(r)}`;
  return (
    <g>
      <defs>
        <mask id={maskId}>
          <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} fill="white" />
          <circle cx={cx + r * 0.28} cy={cy} r={r * 0.64} fill="black" />
        </mask>
      </defs>
      <circle cx={cx - r * 0.08} cy={cy} r={r * 0.78} fill={color} mask={`url(#${maskId})`} />
    </g>
  );
}

export const FactionFlagSvg: React.FC<FactionFlagSvgProps> = ({ flag, className = 'w-16 h-10' }) => {
  const w = 96;
  const h = 60;
  let emblemX = w * 0.5;
  let emblemY = h * 0.5;
  let emblemR = Math.min(w, h) * 0.28;

  if (flag.layout === 'NORDIC_CROSS') {
    emblemX = w * 0.36;
    emblemR = Math.min(w, h) * 0.22;
  } else if (flag.layout === 'CANTON') {
    emblemX = w * 0.23;
    emblemY = h * 0.28;
    emblemR = Math.min(w, h) * 0.2;
  } else if (flag.layout === 'CHEVRON') {
    emblemX = w * 0.18;
    emblemR = Math.min(w, h) * 0.2;
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={`rounded-sm border border-white/20 shadow-sm shrink-0 ${className}`}
      aria-label="Faction flag"
    >
      <rect x={0} y={0} width={w} height={h} fill={flag.primaryColor} />

      {flag.layout === 'HORIZONTAL_BICOLOR' && (
        <>
          <rect x={0} y={h * 0.5} width={w} height={h * 0.5} fill={flag.secondaryColor} />
          <rect x={0} y={h * 0.46} width={w} height={h * 0.08} fill={flag.tertiaryColor} />
        </>
      )}

      {flag.layout === 'VERTICAL_TRICOLOR' && (
        <>
          <rect x={w / 3} y={0} width={w / 3} height={h} fill={flag.secondaryColor} />
          <rect x={(w * 2) / 3} y={0} width={w / 3} height={h} fill={flag.tertiaryColor} />
        </>
      )}

      {flag.layout === 'HORIZONTAL_TRICOLOR' && (
        <>
          <rect x={0} y={h / 3} width={w} height={h / 3} fill={flag.secondaryColor} />
          <rect x={0} y={(h * 2) / 3} width={w} height={h / 3} fill={flag.tertiaryColor} />
        </>
      )}

      {flag.layout === 'NORDIC_CROSS' && (
        <>
          <rect x={w * 0.27} y={0} width={w * 0.18} height={h} fill={flag.secondaryColor} />
          <rect x={0} y={h * 0.35} width={w} height={h * 0.3} fill={flag.secondaryColor} />
          <rect x={w * 0.31} y={0} width={w * 0.1} height={h} fill={flag.tertiaryColor} />
          <rect x={0} y={h * 0.41} width={w} height={h * 0.18} fill={flag.tertiaryColor} />
        </>
      )}

      {flag.layout === 'CANTON' && (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <rect
              key={i}
              x={0}
              y={(i * h) / 5}
              width={w}
              height={h / 5 + 0.5}
              fill={i % 2 === 0 ? flag.primaryColor : flag.secondaryColor}
            />
          ))}
          <rect x={0} y={0} width={w * 0.46} height={h * 0.56} fill={flag.tertiaryColor} />
        </>
      )}

      {flag.layout === 'DIAGONAL' && (
        <>
          <polygon points={`${w},0 ${w},${h} 0,${h}`} fill={flag.secondaryColor} />
          <line
            x1={0}
            y1={h}
            x2={w}
            y2={0}
            stroke={flag.tertiaryColor}
            strokeWidth={h * 0.14}
          />
        </>
      )}

      {flag.layout === 'CHEVRON' && (
        <>
          <rect x={0} y={h * 0.5} width={w} height={h * 0.5} fill={flag.secondaryColor} />
          <polygon points={`0,0 ${w * 0.46},${h * 0.5} 0,${h}`} fill={flag.tertiaryColor} />
        </>
      )}

      {renderSvgEmblem(flag.emblem, emblemX, emblemY, emblemR, flag.emblemColor)}

      {/* Subtle woven fabric sheen */}
      <linearGradient id="flagFabricSheen" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.14" />
        <stop offset="30%" stopColor="#000000" stopOpacity="0.08" />
        <stop offset="65%" stopColor="#FFFFFF" stopOpacity="0.08" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0.14" />
      </linearGradient>
      <rect x={0} y={0} width={w} height={h} fill="url(#flagFabricSheen)" />
    </svg>
  );
};

interface FlagDesignerModalProps {
  initialFlag: FactionFlagConfig;
  onSave: (nextFlag: FactionFlagConfig) => void;
  onClose: () => void;
}

export const FlagDesignerModal: React.FC<FlagDesignerModalProps> = ({
  initialFlag,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<FactionFlagConfig>({ ...initialFlag });
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const renderPreview = (now: number) => {
      const canvas = previewCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          // Subtle base concrete pad under flagpole
          ctx.fillStyle = '#242B28';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.lineWidth = 1;
          for (let gx = 0; gx <= canvas.width; gx += 24) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, canvas.height);
            ctx.stroke();
          }
          ctx.fillStyle = '#3B4540';
          ctx.beginPath();
          ctx.arc(54, 134, 10, 0, Math.PI * 2);
          ctx.fill();

          drawFlagpoleWithClothFlag(
            ctx,
            draft,
            54,
            134,
            106,
            128,
            78,
            (now - start) / 1000,
            0.4
          );
        }
      }
      raf = requestAnimationFrame(renderPreview);
    };
    raf = requestAnimationFrame(renderPreview);
    return () => cancelAnimationFrame(raf);
  }, [draft]);

  const handleRandomize = () => {
    const layout = LAYOUT_OPTIONS[Math.floor(Math.random() * LAYOUT_OPTIONS.length)].id;
    const emblem = EMBLEM_OPTIONS[Math.floor(Math.random() * EMBLEM_OPTIONS.length)].id;
    const pick = () => TACTICAL_SWATCHES[Math.floor(Math.random() * TACTICAL_SWATCHES.length)];
    const primaryColor = pick();
    let secondaryColor = pick();
    if (secondaryColor === primaryColor) secondaryColor = '#0F172A';
    const tertiaryColor = pick();
    const emblemColor = '#F8FAFC';
    setDraft({
      layout,
      primaryColor,
      secondaryColor,
      tertiaryColor,
      emblem,
      emblemColor,
    });
  };

  const renderColorRow = (
    label: string,
    value: string,
    onChange: (hex: string) => void
  ) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#CBD5E1] font-medium">{label}</span>
        <span className="font-mono-tabular text-[#94A3B8] uppercase">{value}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {TACTICAL_SWATCHES.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => onChange(hex)}
            aria-label={`${label} ${hex}`}
            className={`w-7 h-7 rounded border transition-transform cursor-pointer ${
              value.toUpperCase() === hex.toUpperCase()
                ? 'border-white scale-110 ring-2 ring-[#3B82F6]'
                : 'border-white/20 hover:scale-105'
            }`}
            style={{ backgroundColor: hex }}
          />
        ))}
        <label className="w-7 h-7 rounded border border-white/25 overflow-hidden cursor-pointer relative bg-[#111615] flex items-center justify-center text-[10px] text-[#94A3B8]">
          <span>+</span>
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-label={`${label} custom color`}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Base Flag Studio"
    >
      <div className="w-full max-w-4xl max-h-[92dvh] bg-[#181F1D] border border-white/15 rounded-md shadow-2xl flex flex-col overflow-hidden">
        <header className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-4 bg-[#141A18]">
          <div className="flex items-center gap-2.5">
            <Flag className="w-5 h-5 text-[#60A5FA]" />
            <div>
              <h2 className="font-display text-xl font-bold text-white leading-tight">
                Command Base Flag Studio
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Flies on your Forward Operating Base and captured sector command posts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Flag Studio"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded bg-[#1E2724] hover:bg-[#2A3632] text-[#CBD5E1] hover:text-white border border-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-6">
          {/* Left Column: Live Animated Flagpole Preview & Presets */}
          <div className="md:col-span-5 space-y-4">
            <div className="bg-[#111615] border border-white/10 rounded-md p-4 flex flex-col items-center gap-3">
              <canvas
                ref={previewCanvasRef}
                width={230}
                height={155}
                className="w-full max-w-[230px] h-[155px] rounded border border-white/10"
              />
              <div className="w-full flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2.5">
                  <FactionFlagSvg flag={draft} className="w-14 h-9" />
                  <span className="text-xs text-[#94A3B8]">Live FOB Mast</span>
                </div>
                <button
                  type="button"
                  onClick={handleRandomize}
                  className="min-h-[36px] px-3 py-1.5 bg-[#1D2623] hover:bg-[#27332F] border border-white/15 rounded text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>Randomize</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#94A3B8]">Quick Standards</div>
              <div className="grid grid-cols-2 gap-2">
                {FLAG_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => setDraft({ ...preset.config })}
                    className="min-h-[44px] px-2.5 py-2 bg-[#141A18] hover:bg-[#222B28] border border-white/10 rounded flex items-center gap-2 text-left transition-colors cursor-pointer"
                  >
                    <FactionFlagSvg flag={preset.config} className="w-9 h-6" />
                    <span className="text-xs font-medium text-[#E6ECEA] truncate">
                      {preset.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Layout, Emblem & Colors */}
          <div className="md:col-span-7 space-y-5">
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#94A3B8]">Banner Pattern</div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, layout: opt.id }))}
                    className={`min-h-[42px] px-2 py-1.5 rounded border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                      draft.layout === opt.id
                        ? 'bg-[#283532] border-[#3B82F6] text-white'
                        : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <FactionFlagSvg flag={{ ...draft, layout: opt.id }} className="w-7 h-5" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#94A3B8]">Division Emblem</div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {EMBLEM_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, emblem: opt.id }))}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded border text-xs font-medium transition-colors cursor-pointer ${
                      draft.emblem === opt.id
                        ? 'bg-[#283532] border-[#3B82F6] text-white'
                        : 'bg-[#141A18] border-white/10 text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-white/10">
              {renderColorRow('Primary Field', draft.primaryColor, (c) =>
                setDraft((d) => ({ ...d, primaryColor: c }))
              )}
              {renderColorRow('Secondary Field', draft.secondaryColor, (c) =>
                setDraft((d) => ({ ...d, secondaryColor: c }))
              )}
              {renderColorRow('Accent Stripe / Canton', draft.tertiaryColor, (c) =>
                setDraft((d) => ({ ...d, tertiaryColor: c }))
              )}
              {draft.emblem !== 'NONE' &&
                renderColorRow('Emblem Insignia', draft.emblemColor, (c) =>
                  setDraft((d) => ({ ...d, emblemColor: c }))
                )}
            </div>
          </div>
        </div>

        <footer className="px-5 py-3.5 border-t border-white/10 bg-[#141A18] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-medium bg-[#1D2623] hover:bg-[#27332F] border border-white/15 rounded text-[#CBD5E1] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="min-h-[42px] px-5 py-2 text-xs sm:text-sm font-semibold bg-[#3B82F6] hover:bg-[#2563EB] text-white rounded flex items-center gap-2 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>Save Base Flag</span>
          </button>
        </footer>
      </div>
    </div>
  );
};
