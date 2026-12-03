import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock';
import { getSeasonHex } from '../../../constants/reverie';
import {
  computeRollOutcome,
  rollSingleDie,
  type ActiveRollSession,
  type DieSize,
} from '../../../utils/diceRoller';

interface ConvictionOption {
  name: string;
  season: string;
  rank: number;
}

interface DiscoRollOverlayProps {
  session: ActiveRollSession;
  charName: string;
  currentStrain: number;
  strainMaxVal: number;
  exertStrainCost: number;
  currentDp: number;
  namedConvictions: ConvictionOption[];
  readOnly?: boolean;
  combatResult?: ReactNode;
  acceptLabel?: string;
  onExertDie: (dieId: string) => void;
  onSpendDestiny: (conviction: ConvictionOption) => void;
  onAccept: (session: ActiveRollSession, restoreVigor: boolean, restoreStrain: boolean) => void;
}

interface FaceTrackEntry {
  prev: number;
  curr: number;
  step: number;
}

const D6_PIP_POSITIONS: Record<number, number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function rollDistinctFace(size: DieSize, previous: number): number {
  if (size === 'coinflip') {
    return previous >= 2 ? 1 : 2;
  }
  const sides = size === 'd6' ? 6 : 20;
  let candidate = rollSingleDie(size);
  if (sides > 1 && candidate === previous) {
    candidate = (candidate % sides) + 1;
  }
  return candidate;
}

function renderDieFaceContent(
  size: DieSize,
  value: number,
  pipToneClass: string,
  textToneClass: string
) {
  if (size === 'coinflip') {
    const isHeads = value >= 2;
    return (
      <span className={`font-sans font-extrabold text-[10px] sm:text-xs uppercase tracking-[0.14em] transition-colors duration-300 ${textToneClass}`}>
        {isHeads ? 'HEADS' : 'TAILS'}
      </span>
    );
  }

  if (size === 'd6') {
    const v = Math.max(1, Math.min(6, value));
    const active = new Set(D6_PIP_POSITIONS[v] || [4]);
    return (
      <div className="w-8 h-8 sm:w-10 sm:h-10 grid grid-cols-3 grid-rows-3 place-items-center">
        {Array.from({ length: 9 }).map((_, i) => (
          <span
            key={i}
            className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full transition-colors duration-300 ${
              active.has(i) ? pipToneClass : 'bg-transparent'
            }`}
          />
        ))}
      </div>
    );
  }

  return (
    <span className={`font-sans font-bold text-base sm:text-xl tabular-nums translate-y-[2px] sm:translate-y-[3px] transition-colors duration-300 ${textToneClass}`}>
      {value}
    </span>
  );
}

export default function DiscoRollOverlay({
  session,
  charName,
  currentStrain,
  strainMaxVal,
  exertStrainCost,
  currentDp,
  namedConvictions,
  readOnly = false,
  combatResult,
  acceptLabel,
  onExertDie,
  onSpendDestiny,
  onAccept,
}: DiscoRollOverlayProps) {
  useBodyScrollLock(true);

  const [isVisible, setIsVisible] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const [settledDieIds, setSettledDieIds] = useState<Set<string>>(() => new Set());
  const [faceTrack, setFaceTrack] = useState<Record<string, FaceTrackEntry>>({});
  const [pickDieForExert, setPickDieForExert] = useState(false);
  const [destinyMenuOpen, setDestinyMenuOpen] = useState(false);

  // Radiant Success selectable option (single mutual-exclusion choice applied upon closing)
  const [radiantChoice, setRadiantChoice] = useState<'none' | 'vigor' | 'strain'>('none');

  // Fade in backdrop blur and elements on mount
  useEffect(() => {
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setIsVisible(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const rollingKey = `${session.id}:${session.rollSerial}:${session.rollingDieIds.join(',')}`;

  useEffect(() => {
    setRadiantChoice('none');
    const rollingIds = session.rollingDieIds;
    if (rollingIds.length === 0) {
      setSettledDieIds(new Set(session.dice.map((d) => d.id)));
      return;
    }

    const rollingSet = new Set(rollingIds);
    setSettledDieIds(
      new Set(session.dice.filter((d) => !rollingSet.has(d.id)).map((d) => d.id))
    );

    // Seed initial reel faces for newly rolling dice
    setFaceTrack((prevTrack) => {
      const next: Record<string, FaceTrackEntry> = { ...prevTrack };
      for (const die of session.dice) {
        if (rollingSet.has(die.id)) {
          const prevVal = prevTrack[die.id]?.curr ?? rollSingleDie(die.size);
          const currVal = rollDistinctFace(die.size, prevVal);
          next[die.id] = {
            prev: prevVal,
            curr: currVal,
            step: (prevTrack[die.id]?.step ?? 0) + 1,
          };
        }
      }
      return next;
    });

    const settledLocal = new Set<string>(
      session.dice.filter((d) => !rollingSet.has(d.id)).map((d) => d.id)
    );

    const intervalId = window.setInterval(() => {
      setFaceTrack((prevTrack) => {
        const next: Record<string, FaceTrackEntry> = { ...prevTrack };
        let changed = false;
        for (const die of session.dice) {
          if (rollingSet.has(die.id) && !settledLocal.has(die.id)) {
            const current = prevTrack[die.id]?.curr ?? die.value;
            const rolled = rollDistinctFace(die.size, current);
            next[die.id] = {
              prev: current,
              curr: rolled,
              step: (prevTrack[die.id]?.step ?? 0) + 1,
            };
            changed = true;
          }
        }
        return changed ? next : prevTrack;
      });
    }, 115);

    const timers: number[] = [];
    rollingIds.forEach((dieId, orderIdx) => {
      const settleMs = rollingIds.length === 1 ? 1050 : 950 + orderIdx * 360;
      const t = window.setTimeout(() => {
        settledLocal.add(dieId);
        setSettledDieIds((prev) => {
          const next = new Set(prev);
          next.add(dieId);
          return next;
        });
      }, settleMs);
      timers.push(t);
    });

    return () => {
      window.clearInterval(intervalId);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [rollingKey]);

  const allSettled = useMemo(
    () => session.dice.every((d) => settledDieIds.has(d.id)),
    [session.dice, settledDieIds]
  );

  const handleSkipAnimation = () => {
    if (!allSettled && !isClosing) {
      setSettledDieIds(new Set(session.dice.map((d) => d.id)));
    }
  };

  const handleAcceptClick = () => {
    if (!allSettled || isClosing) return;
    setIsClosing(true);
    setIsVisible(false);
    closeTimerRef.current = window.setTimeout(() => {
      onAccept(session, radiantChoice === 'vigor', radiantChoice === 'strain');
    }, 300);
  };

  const outcome = useMemo(() => computeRollOutcome(session), [session]);

  const isThreeD6 = session.dice.filter((d) => d.size === 'd6').length === 3;
  const isOverStrainLimit = currentStrain > strainMaxVal;
  const canExert = !readOnly && allSettled && !isClosing && !isOverStrainLimit && isThreeD6;
  const canSpendDestiny =
    !readOnly &&
    allSettled &&
    !isClosing &&
    !session.destinyApplied &&
    currentDp >= 1 &&
    namedConvictions.length > 0 &&
    isThreeD6;

  // Verdict container classes aligned with yellow/green/red UI conventions
  const verdictBoxClass = useMemo(() => {
    if (outcome.outcomeTone === 'radiant') {
      return 'rev-keep-color border-yellow-400/85 bg-yellow-950/80 text-yellow-100';
    }
    if (outcome.outcomeTone === 'success') {
      return 'rev-keep-color border-green-700 bg-green-950/75 text-green-200';
    }
    if (outcome.outcomeTone === 'failure') {
      return 'rev-keep-color border-red-700 bg-red-950/75 text-red-200';
    }
    return 'border-white/30 bg-black/45 text-white';
  }, [outcome.outcomeTone]);

  return createPortal(
    <div
      className={`fixed inset-0 z-[420] flex items-center justify-center p-2.5 sm:p-6 transition-[backdrop-filter,opacity] duration-300 ease-out ${
        isVisible && !isClosing
          ? 'rev-roll-blur opacity-100'
          : 'rev-roll-blur-none opacity-0 pointer-events-none'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`Skill Check: ${session.title}`}
    >
      <div
        className={`relative w-full max-w-lg max-h-[96dvh] sm:max-h-[90vh] flex flex-col text-white overflow-y-auto no-scrollbar p-3 sm:p-6 transition-all duration-300 ease-out ${
          isVisible && !isClosing ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-2 scale-[0.98]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 sm:gap-4 border-b border-white/20 pb-2.5 mb-2.5 sm:pb-4 sm:mb-5">
          <div className="space-y-0.5 sm:space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-neutral-300">
              <span>{charName}</span>
              {session.advantageMode !== 'normal' && (
                <span className="px-1.5 py-0.5 rounded border border-white/30 text-[10px]">
                  {session.advantageMode}
                </span>
              )}
            </div>
            <h2 className="font-spectral font-bold text-xl sm:text-3xl leading-tight text-white tracking-wide">
              {session.title}
            </h2>
          </div>

          {session.targetValue !== undefined && (
            <div className="px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded-lg border border-white/30 bg-black/40 text-center shrink-0">
              <span className="text-[9px] sm:text-[10px] uppercase tracking-widest text-neutral-400 font-bold block">
                {session.targetLabel || 'CL'}
              </span>
              <span className="font-sans text-lg sm:text-xl leading-tight font-bold text-white tabular-nums">
                {session.category === 'death_save' ? `${session.targetValue}+` : session.targetValue}
              </span>
            </div>
          )}
        </div>

        {/* Dice Stage */}
        <div
          onClick={handleSkipAnimation}
          className={`flex flex-col items-center justify-center py-1.5 sm:py-4 ${
            !allSettled ? 'cursor-pointer' : ''
          }`}
          title={!allSettled ? 'Click to settle dice immediately' : undefined}
        >
          <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
            {session.dice.map((die) => {
              const isSettled = settledDieIds.has(die.id);
              const track = faceTrack[die.id];
              const currVal = track?.curr ?? die.value;
              const prevVal = track?.prev ?? die.value;
              const step = track?.step ?? 0;
              const isCoin = die.size === 'coinflip';
              const isD20 = die.size === 'd20';
              const clickableForExert = pickDieForExert && isSettled && !isClosing;

              const isRadiantOutcome = allSettled && outcome.outcomeTone === 'radiant';
              const isSuccessOutcome = allSettled && outcome.outcomeTone === 'success';
              const isFailureOutcome = allSettled && outcome.outcomeTone === 'failure';

              let boxBorderClass = 'border-white/85';
              let pipToneClass = 'bg-white';
              let textToneClass = 'text-white';

              if (clickableForExert) {
                boxBorderClass = 'rev-keep-color border-amber-400 ring-2 ring-amber-400/50';
                pipToneClass = 'rev-keep-color bg-amber-400';
                textToneClass = 'rev-keep-color text-amber-400';
              } else if (isRadiantOutcome) {
                boxBorderClass = 'rev-keep-color border-yellow-400';
                pipToneClass = 'rev-keep-color bg-yellow-400';
                textToneClass = 'rev-keep-color text-yellow-400';
              } else if (isSuccessOutcome) {
                boxBorderClass = 'rev-keep-color border-green-500';
                pipToneClass = 'rev-keep-color bg-green-500';
                textToneClass = 'rev-keep-color text-green-500';
              } else if (isFailureOutcome) {
                boxBorderClass = 'rev-keep-color border-red-500';
                pipToneClass = 'rev-keep-color bg-red-500';
                textToneClass = 'rev-keep-color text-red-500';
              }

              const dieStageClass = isD20
                ? 'w-16 h-16 sm:w-20 sm:h-20'
                : `w-12 h-12 sm:w-16 sm:h-16 rounded-lg border-2 bg-transparent ${boxBorderClass}`;

              return (
                <button
                  key={die.id}
                  type="button"
                  disabled={!clickableForExert}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!clickableForExert) return;
                    setPickDieForExert(false);
                    onExertDie(die.id);
                  }}
                  className={`flex flex-col items-center transition-transform duration-200 ${
                    clickableForExert ? 'cursor-pointer scale-110' : 'cursor-default'
                  }`}
                >
                  {isCoin ? (
                    <div className="relative w-16 h-16 sm:w-20 sm:h-20 select-none">
                      <div
                        key={!isSettled ? `coin-roll-${step}` : `coin-settled-${session.rollSerial}-${die.id}`}
                        className={`relative w-full h-full rounded-full border-2 bg-white/[0.05] shadow-[inset_0_0_12px_rgba(255,255,255,0.1)] flex items-center justify-center transition-colors duration-300 ${boxBorderClass} ${
                          !isSettled ? 'coin-flip-step opacity-95' : 'coin-flip-settle opacity-100'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-1.5 rounded-full border border-dashed opacity-60 transition-colors duration-300 ${boxBorderClass}`}
                        />
                        {renderDieFaceContent(
                          die.size,
                          !isSettled ? currVal : die.value,
                          pipToneClass,
                          textToneClass
                        )}
                      </div>
                    </div>
                  ) : (
                    <div
                      className={`relative overflow-hidden flex items-center justify-center select-none transition-[border-color,opacity] duration-300 ${dieStageClass} ${
                        !isSettled ? 'opacity-95' : 'opacity-100'
                      }`}
                    >
                      {/* Icosahedral d20 vector silhouette & facets */}
                      {isD20 && (
                        <svg
                          viewBox="0 0 100 100"
                          shapeRendering="geometricPrecision"
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-0 w-full h-full transition-colors duration-300 ${textToneClass}`}
                        >
                          <polygon
                            points="50,4 90,27 90,73 50,96 10,73 10,27"
                            fill="rgba(0,0,0,0.45)"
                            stroke="currentColor"
                            strokeWidth="4"
                            strokeLinejoin="round"
                          />
                          <polygon
                            points="50,22 75,65 25,65"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinejoin="round"
                            opacity="0.82"
                          />
                          <g stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.7">
                            <line x1="50" y1="22" x2="50" y2="4" />
                            <line x1="50" y1="22" x2="10" y2="27" />
                            <line x1="50" y1="22" x2="90" y2="27" />
                            <line x1="25" y1="65" x2="10" y2="27" />
                            <line x1="25" y1="65" x2="10" y2="73" />
                            <line x1="25" y1="65" x2="50" y2="96" />
                            <line x1="75" y1="65" x2="90" y2="27" />
                            <line x1="75" y1="65" x2="90" y2="73" />
                            <line x1="75" y1="65" x2="50" y2="96" />
                          </g>
                        </svg>
                      )}

                      {/* Slot-machine downward rotating face reel */}
                      <div
                        className="relative w-full h-full overflow-hidden"
                        style={
                          isD20
                            ? { clipPath: 'polygon(50% 6%, 88% 28%, 88% 72%, 50% 94%, 12% 72%, 12% 28%)' }
                            : undefined
                        }
                      >
                        {!isSettled ? (
                          <div
                            key={`roll-${step}`}
                            className="absolute inset-x-0 top-0 h-[200%] flex flex-col dice-slot-step"
                          >
                            <div className="h-1/2 w-full flex items-center justify-center">
                              {renderDieFaceContent(die.size, currVal, pipToneClass, textToneClass)}
                            </div>
                            <div className="h-1/2 w-full flex items-center justify-center">
                              {renderDieFaceContent(die.size, prevVal, pipToneClass, textToneClass)}
                            </div>
                          </div>
                        ) : (
                          <div
                            key={`settled-${session.rollSerial}-${die.id}`}
                            className="absolute inset-x-0 top-0 h-[200%] flex flex-col dice-slot-settle"
                          >
                            <div className="h-1/2 w-full flex items-center justify-center">
                              {renderDieFaceContent(die.size, die.value, pipToneClass, textToneClass)}
                            </div>
                            <div className="h-1/2 w-full flex items-center justify-center">
                              {renderDieFaceContent(die.size, currVal, pipToneClass, textToneClass)}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {clickableForExert && (
                    <span className="rev-keep-color text-[10px] font-bold uppercase tracking-wider text-amber-300 mt-1 animate-pulse">
                      Reroll
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Smooth collapsible Rolling indicator so disappearing doesn't snap */}
          <div
            className={`grid w-full transition-[grid-template-rows,opacity] duration-500 ease-out ${
              !allSettled ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden min-h-0 flex justify-center">
              <span className="pt-1.5 sm:pt-3 text-xs uppercase tracking-widest text-neutral-300">
                Rolling...
              </span>
            </div>
          </div>
        </div>

        {/* Settled Results & Verdict — smoothly expands and pushes dice upward */}
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            allSettled
              ? 'grid-rows-[1fr] opacity-100'
              : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden min-h-0">
            <div className="space-y-2.5 sm:space-y-4 pt-1.5 sm:pt-3">
              {!outcome.isPureCoinflip && (
                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 py-2 sm:px-4 sm:py-3 rounded-lg border border-white/20 bg-black/40 text-xs sm:text-sm font-sans">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="px-1.5 sm:px-2 py-0.5 rounded bg-white/20 font-bold text-white tabular-nums">
                      Dice: {outcome.diceSum}
                    </span>
                    {session.baseModifiers.map((m, idx) => (
                      <span
                        key={idx}
                        className={`rev-keep-color px-1.5 sm:px-2 py-0.5 rounded border tabular-nums ${
                          m.value >= 0
                            ? 'bg-green-950/75 border-green-700 text-green-300'
                            : 'bg-red-950/75 border-red-700 text-red-300'
                        }`}
                      >
                        {m.value >= 0 ? `+${m.value}` : m.value} {m.label}
                      </span>
                    ))}
                    {session.destinyApplied && (
                      <span className="rev-keep-color px-1.5 sm:px-2 py-0.5 rounded bg-green-950/75 border border-green-700 text-green-300 tabular-nums">
                        +{session.destinyApplied.bonus} {session.destinyApplied.convictionName}
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-1.5 sm:gap-2 ml-auto">
                    <span className="text-[11px] sm:text-xs uppercase tracking-widest text-neutral-400 font-bold">Total</span>
                    <span className="font-sans font-bold text-xl sm:text-2xl text-white tabular-nums">
                      {outcome.total}
                    </span>
                  </div>
                </div>
              )}

              {session.category === 'combat' ? combatResult : (
                /* Verdict Box (Yellow on Radiant, Green on Success, Red on Failure) */
                <div className={`rounded-xl border p-2.5 sm:p-4 text-center space-y-1.5 sm:space-y-3 transition-colors duration-300 ${verdictBoxClass}`}>
                  <div
                    className={`font-sans font-bold text-lg sm:text-xl tracking-wider uppercase ${
                      outcome.outcomeTone === 'radiant'
                        ? 'rev-keep-color text-yellow-300 drop-shadow-[0_0_10px_rgba(250,204,21,0.45)]'
                        : ''
                    }`}
                  >
                    {outcome.outcomeLabel}
                  </div>

                  {outcome.outcomeTone === 'radiant' &&
                    (session.category === 'skill' ||
                      session.category === 'special_skill' ||
                      session.category === 'attribute') && (
                      <div className="space-y-2 sm:space-y-3 pt-1.5 sm:pt-2 border-t border-yellow-500/50 text-left">
                        <p className="rev-keep-color text-[11px] sm:text-xs text-yellow-100/90 leading-snug sm:leading-relaxed">
                          Radiant Success (CL +4): Choose one restoration option below to apply when closing this roll.
                        </p>
                        <div className="grid grid-cols-2 gap-1.5 sm:gap-2" role="radiogroup" aria-label="Radiant Success restoration choice">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={radiantChoice === 'vigor'}
                            onClick={() =>
                              setRadiantChoice((prev) => (prev === 'vigor' ? 'none' : 'vigor'))
                            }
                            className={`rev-keep-color flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-semibold cursor-pointer p-1.5 sm:p-2 rounded border transition-colors text-left ${
                              radiantChoice === 'vigor'
                                ? 'border-yellow-400 bg-yellow-900/65 text-yellow-50'
                                : 'border-yellow-500/50 bg-yellow-900/30 hover:bg-yellow-900/50 text-yellow-100'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                radiantChoice === 'vigor' ? 'border-yellow-300' : 'border-yellow-400/60'
                              }`}
                            >
                              {radiantChoice === 'vigor' && (
                                <span className="w-2 h-2 rounded-full bg-yellow-300" />
                              )}
                            </span>
                            <span>Restore 3 Vigor</span>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={radiantChoice === 'strain'}
                            onClick={() =>
                              setRadiantChoice((prev) => (prev === 'strain' ? 'none' : 'strain'))
                            }
                            className={`rev-keep-color flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-semibold cursor-pointer p-1.5 sm:p-2 rounded border transition-colors text-left ${
                              radiantChoice === 'strain'
                                ? 'border-yellow-400 bg-yellow-900/65 text-yellow-50'
                                : 'border-yellow-500/50 bg-yellow-900/30 hover:bg-yellow-900/50 text-yellow-100'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                radiantChoice === 'strain' ? 'border-yellow-300' : 'border-yellow-400/60'
                              }`}
                            >
                              {radiantChoice === 'strain' && (
                                <span className="w-2 h-2 rounded-full bg-yellow-300" />
                              )}
                            </span>
                            <span>Restore 3 Strain</span>
                          </button>
                        </div>
                      </div>
                    )}
                </div>
              )}

              {/* Destiny Menu — smooth collapsible height */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                  destinyMenuOpen
                    ? 'grid-rows-[1fr] opacity-100'
                    : '!mt-0 grid-rows-[0fr] opacity-0 pointer-events-none'
                }`}
              >
                <div className="overflow-hidden min-h-0">
                  <div className="rounded-xl border border-white/30 bg-black/80 p-2.5 sm:p-3.5 space-y-1.5 sm:space-y-2">
                    <div className="flex items-center justify-between text-[11px] sm:text-xs font-bold uppercase tracking-wider text-cyan-300">
                      <span>Spend 1 Destiny Point — Choose Conviction</span>
                      <button type="button" onClick={() => setDestinyMenuOpen(false)} className="text-neutral-400 hover:text-white">
                        Close
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                      {namedConvictions.map((conv) => {
                        const sColor = getSeasonHex(conv.season);
                        return (
                          <button
                            key={conv.name}
                            type="button"
                            onClick={() => {
                              setDestinyMenuOpen(false);
                              onSpendDestiny(conv);
                            }}
                            className="px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg border border-white/20 bg-black/50 hover:bg-white/10 flex items-center justify-between gap-2 text-left"
                          >
                            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                              <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rotate-45 shrink-0" style={{ backgroundColor: sColor }} />
                              <div className="min-w-0">
                                <div className="text-xs sm:text-sm font-bold text-white truncate">{conv.name}</div>
                                <div className="text-[9px] sm:text-[10px] uppercase text-neutral-400">{conv.season}</div>
                              </div>
                            </div>
                            <span className="font-bold text-xs sm:text-sm text-cyan-300 tabular-nums">+{conv.rank}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Post-Roll Actions */}
              {isThreeD6 && (
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <button
                    type="button"
                    disabled={!canExert}
                    onClick={() => {
                      setDestinyMenuOpen(false);
                      setPickDieForExert((prev) => !prev);
                    }}
                    className={`min-h-[38px] sm:min-h-[44px] px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg border text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-colors flex flex-col items-center justify-center text-center leading-tight ${
                      pickDieForExert
                        ? 'rev-keep-color bg-amber-900 border-amber-400 text-amber-100'
                        : canExert
                        ? 'rev-keep-color bg-black/60 hover:bg-black/80 border-amber-500/60 text-amber-200'
                        : 'bg-black/20 border-white/10 text-neutral-500 cursor-not-allowed'
                    }`}
                  >
                    <span>Exert (+{exertStrainCost} SN)</span>
                  </button>

                  <button
                    type="button"
                    disabled={!canSpendDestiny}
                    onClick={() => {
                      setPickDieForExert(false);
                      setDestinyMenuOpen((prev) => !prev);
                    }}
                    className={`min-h-[38px] sm:min-h-[44px] px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg border text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-colors flex flex-col items-center justify-center text-center leading-tight ${
                      session.destinyApplied
                        ? 'rev-keep-color bg-cyan-950 border-cyan-600 text-cyan-200'
                        : canSpendDestiny
                        ? 'rev-keep-color bg-black/60 hover:bg-black/80 border-cyan-500/60 text-cyan-200'
                        : 'bg-black/20 border-white/10 text-neutral-500 cursor-not-allowed'
                    }`}
                  >
                    <span>
                      {session.destinyApplied
                        ? `Destiny: ${session.destinyApplied.convictionName} (+${session.destinyApplied.bonus})`
                        : 'Spend Destiny (-1 DP)'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Accept Button */}
        <div className="pt-2.5 sm:pt-5">
          <button
            type="button"
            disabled={!allSettled || isClosing}
            onClick={handleAcceptClick}
            className={`w-full min-h-[42px] sm:min-h-[48px] rounded-lg font-bold text-sm sm:text-base uppercase tracking-[0.2em] transition-all ${
              allSettled && !isClosing
                ? 'bg-white hover:bg-neutral-200 text-black cursor-pointer shadow-xl'
                : 'bg-white/20 text-neutral-400 cursor-not-allowed'
            }`}
          >
            {allSettled ? acceptLabel || 'Accept' : 'Rolling...'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
