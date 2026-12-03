import { useState } from 'react';
import type { ObrVitalsSnapshot, VitalKind } from '../types';
import { formatAllVitalsForToken, formatApCornerCounter } from '../vitalsFormatter';

export default function ObrVitalBarsPreview({
  snapshot,
  showAp,
  canEdit,
  onAdjust,
}: {
  snapshot: ObrVitalsSnapshot;
  showAp: boolean;
  canEdit: boolean;
  onAdjust?: (key: VitalKind | 'tvg', delta: number) => void;
}) {
  const [adjustingTvg, setAdjustingTvg] = useState(false);
  const allBars = formatAllVitalsForToken(snapshot, showAp);
  const meterBars = allBars.filter((b) => b.kind !== 'ap');
  const hasAp = showAp && (snapshot.apMax > 0 || snapshot.ap > 0);
  const apCounter = formatApCornerCounter(snapshot);

  return (
    <div className="flex flex-col gap-2">
      {meterBars.map((bar) => {
        const isVigor = bar.kind === 'vigor';
        const adjustKey: VitalKind | 'tvg' = isVigor && adjustingTvg ? 'tvg' : bar.kind;

        return (
          <div key={bar.kind} className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center justify-between gap-2 text-[11px] leading-none">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="vital-static font-bold uppercase tracking-wider"
                  style={{ color: bar.titleColor }}
                >
                  {bar.shortLabel}
                </span>
                <span className="text-[10px] text-zinc-400 font-medium truncate">
                  {bar.label}
                </span>
                {isVigor && canEdit && onAdjust && (
                  <label className="inline-flex items-center gap-1 text-[9px] font-semibold text-zinc-400 cursor-pointer select-none ml-0.5">
                    <input
                      type="checkbox"
                      checked={adjustingTvg}
                      onChange={(e) => setAdjustingTvg(e.target.checked)}
                      className="h-2.5 w-2.5 rounded"
                      style={{ accentColor: '#76a5af' }}
                    />
                    TVG
                  </label>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-bold tabular-nums text-stone-100">
                  <span style={{ color: bar.valueColor }}>{bar.current}</span>
                  {isVigor && bar.tvg > 0 && (
                    <span className="text-[#76a5af]">+{bar.tvg}</span>
                  )}
                  <span className="font-normal text-zinc-400">/{bar.max}</span>
                </span>

                {canEdit && onAdjust && (
                  <div className="inline-flex items-center bg-zinc-900 border border-zinc-700 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() => onAdjust(adjustKey, -1)}
                      className="w-5 h-4 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 text-xs font-bold leading-none"
                      aria-label={`Decrease ${adjustKey}`}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => onAdjust(adjustKey, 1)}
                      className="w-5 h-4 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 text-xs font-bold leading-none border-l border-zinc-700"
                      aria-label={`Increase ${adjustKey}`}
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
            </div>

            {!bar.useContinuousFallback ? (
              <div className="vital-static flex w-full gap-0.5 h-2">
                {bar.segments.map((seg, idx) => (
                  <div
                    key={idx}
                    className="vital-static flex-1 h-full rounded-[1px] transition-colors duration-200"
                    style={{
                      backgroundColor: seg.filled ? seg.color : 'rgba(55, 65, 81, 0.55)',
                    }}
                  />
                ))}
              </div>
            ) : isVigor && bar.tvg > 0 ? (
              <div className="vital-static h-2 w-full rounded-full overflow-hidden flex gap-px">
                <div
                  className="h-full"
                  style={{
                    width: `${(bar.max / bar.totalBars) * 100}%`,
                    backgroundColor: 'rgba(55, 65, 81, 0.55)',
                  }}
                >
                  <div
                    className="vital-static h-full transition-all duration-300"
                    style={{
                      width: `${bar.fillRatio * 100}%`,
                      backgroundColor: bar.segmentColor,
                    }}
                  />
                </div>
                <div
                  className="h-full"
                  style={{
                    width: `${(bar.tvg / bar.totalBars) * 100}%`,
                    backgroundColor: '#76a5af',
                  }}
                />
              </div>
            ) : (
              <div
                className="vital-static h-2 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: 'rgba(55, 65, 81, 0.55)' }}
              >
                <div
                  className="vital-static h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${bar.fillRatio * 100}%`,
                    backgroundColor: bar.segmentColor,
                  }}
                />
              </div>
            )}
          </div>
        );
      })}

      {hasAp && (
        <div className="flex items-center justify-between gap-2 pt-1.5 border-t rev-divider-subtle text-[11px]">
          <div className="flex items-center gap-1.5">
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border bg-zinc-950/90"
              style={{
                borderColor: apCounter.borderColor,
                color: apCounter.textColor,
              }}
            >
              AP
            </span>
            <span className="text-[10px] text-zinc-400 font-medium">
              Armour Counter
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-bold tabular-nums" style={{ color: apCounter.textColor }}>
              {apCounter.value}
              <span className="font-normal text-zinc-400">/{apCounter.max}</span>
            </span>

            {canEdit && onAdjust && (
              <div className="inline-flex items-center bg-zinc-900 border border-zinc-700 rounded overflow-hidden">
                <button
                  type="button"
                  onClick={() => onAdjust('ap', -1)}
                  className="w-5 h-4 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 text-xs font-bold leading-none"
                  aria-label="Decrease ap"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => onAdjust('ap', 1)}
                  className="w-5 h-4 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 text-xs font-bold leading-none border-l border-zinc-700"
                  aria-label="Increase ap"
                >
                  +
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
