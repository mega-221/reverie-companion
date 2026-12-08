import { useState } from 'react';
import CompactVitalMeter from '../../components/party/CompactVitalMeter';
import type { ObrVitalsSnapshot, VitalKind } from '../types';
import { formatApCornerCounter } from '../vitalsFormatter';

export default function ObrVitalBarsPreview({
  snapshot,
  showAp,
  canEdit,
  onAdjust,
  compact = false,
  hideDp = false,
}: {
  snapshot: ObrVitalsSnapshot;
  showAp: boolean;
  canEdit: boolean;
  onAdjust?: (key: VitalKind | 'tvg', delta: number) => void;
  compact?: boolean;
  hideDp?: boolean;
}) {
  const [adjustingTvg, setAdjustingTvg] = useState(false);
  const isConstruct = snapshot.entityKind === 'construct';
  const hasAp = (showAp || isConstruct) && (snapshot.apMax > 0 || snapshot.ap > 0);
  const apCounter = formatApCornerCounter(snapshot);

  const renderStepper = (adjustKey: VitalKind | 'tvg') =>
    canEdit && onAdjust ? (
      <div className="inline-flex items-center rev-surface border rounded overflow-hidden">
        <button
          type="button"
          onClick={() => onAdjust(adjustKey, -1)}
          className="w-5.5 h-5 flex items-center justify-center hover:bg-white/10 text-xs font-bold leading-none"
          style={{ color: 'var(--rev-text-muted)' }}
          aria-label={`Decrease ${adjustKey}`}
        >
          −
        </button>
        <button
          type="button"
          onClick={() => onAdjust(adjustKey, 1)}
          className="w-5.5 h-5 flex items-center justify-center hover:bg-white/10 text-xs font-bold leading-none border-l rev-divider-subtle"
          style={{ color: 'var(--rev-text-muted)' }}
          aria-label={`Increase ${adjustKey}`}
        >
          +
        </button>
      </div>
    ) : null;

  return (
    <div className={`flex flex-col ${compact ? 'gap-1.5' : 'gap-2'}`}>
      <CompactVitalMeter
        kind="vigor"
        label="VG"
        subtitle={compact ? undefined : 'Vigor'}
        current={snapshot.vigor}
        max={Math.max(1, snapshot.vigorMax)}
        temporaryVigor={snapshot.tvg}
        barHeightClass={compact ? 'h-1.5' : 'h-2'}
        leftExtra={
          canEdit && onAdjust ? (
            <label
              className="inline-flex items-center gap-1 text-[9px] font-semibold cursor-pointer select-none ml-0.5"
              style={{ color: 'var(--rev-text-muted)' }}
            >
              <input
                type="checkbox"
                checked={adjustingTvg}
                onChange={(e) => setAdjustingTvg(e.target.checked)}
                className="h-2.5 w-2.5 rounded"
                style={{ accentColor: '#76a5af' }}
              />
              TVG
            </label>
          ) : null
        }
        rightExtra={renderStepper(adjustingTvg ? 'tvg' : 'vigor')}
      />

      {!isConstruct && snapshot.strainMax > 0 && (
        <CompactVitalMeter
          kind="strain"
          label="SN"
          subtitle={compact ? undefined : 'Strain'}
          current={snapshot.strain}
          max={Math.max(1, snapshot.strainMax)}
          barHeightClass={compact ? 'h-1.5' : 'h-2'}
          rightExtra={renderStepper('strain')}
        />
      )}

      {!hideDp && !isConstruct && snapshot.dpMax > 0 && (
        <CompactVitalMeter
          kind="dp"
          label="DP"
          subtitle={compact ? undefined : 'Destiny'}
          current={snapshot.dp}
          max={Math.max(1, snapshot.dpMax)}
          barHeightClass={compact ? 'h-1.5' : 'h-2'}
          rightExtra={renderStepper('dp')}
        />
      )}

      {hasAp && (
        <div
          className={`flex items-center justify-between gap-2 border-t rev-divider-subtle text-[11px] ${
            compact ? 'pt-1' : 'pt-1.5'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border rev-surface"
              style={{
                borderColor: apCounter.borderColor,
                color: apCounter.textColor,
              }}
            >
              AP
            </span>
            {!compact && (
              <span className="text-[10px] font-medium" style={{ color: 'var(--rev-text-muted)' }}>
                {isConstruct ? 'Action Points' : 'Armour Counter'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-bold tabular-nums" style={{ color: apCounter.textColor }}>
              {apCounter.value}
              <span className="font-normal" style={{ color: 'var(--rev-text-faint)' }}>
                /{apCounter.max}
              </span>
            </span>

            {renderStepper('ap')}
          </div>
        </div>
      )}
    </div>
  );
}
