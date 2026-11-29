import { useState } from 'react';
import type { Character } from '../../../types';
import { vigorMax, strainMax, dpMax } from '../../../calc';

export default function VitalsCard({ char, updateTracker }: {
  char: Character;
  updateTracker: (key: 'vigor' | 'tvg' | 'strain' | 'dp' | 'ap' | 'acc', amount: number) => void;
}) {
  const [adjustingTvg, setAdjustingTvg] = useState(false);
  const stats = [
    { label: 'Vigor', key: 'vigor', current: char.data.trackers.vigor, max: vigorMax(char.data), color: 'bg-red-500' },
    { label: 'Strain', key: 'strain', current: char.data.trackers.strain, max: strainMax(char.data), color: 'bg-blue-500' },
    { label: 'Destiny', key: 'dp', current: char.data.trackers.dp, max: dpMax(char.data), color: 'bg-yellow-500' }
  ] as const;

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-xl shadow-sm p-4 flex flex-col justify-evenly h-full divide-y divide-gray-700/50">
      {stats.map(({ label, key, current, max, color }) => {
        const isStrain = key === 'strain';
        const isVigor = key === 'vigor';
        const isDestiny = key === 'dp';

        const storedTvg = isVigor ? Math.max(0, char.data.trackers.tvg || 0) : 0;
        const legacyOverflow = isVigor ? Math.max(0, current - max) : 0;
        const tvg = Math.max(storedTvg, legacyOverflow);
        const hasTVG = tvg > 0;

        // State Thresholds
        let isState1 = false;
        let isState2 = false;

        if (isVigor) {
          isState1 = current <= max / 2 && current > 0;
          isState2 = current <= 0;
        } else if (isStrain) {
          isState1 = current >= max; 
          isState2 = current >= max * 2; 
        } else if (isDestiny) {
          isState1 = current >= max / 2 && current < max;
          isState2 = current >= max;
        }

        // Animated Letter Spacing
        let trackingClass = "tracking-[0.25em]";
        if (isState1) trackingClass = "tracking-[0.35em]";
        if (isState2) trackingClass = "tracking-[0.45em]";

        // Dynamic Title & Segment Colors
        let titleColor = 'text-white';
        let segmentColor: string = color;

        if (isVigor) {
          if (hasTVG) {
            titleColor = 'text-[#76a5af]'; 
          } else if (current <= -max) {
            titleColor = 'text-black';
            segmentColor = 'bg-black';
          } else if (current <= 0) {
            titleColor = 'text-red-800';
            segmentColor = 'bg-red-800';
          } else if (current <= max / 2) {
            titleColor = 'text-red-400';
          }
        } else if (isStrain) {
          if (current >= max * 2) {
            titleColor = 'text-purple-600';
            segmentColor = 'bg-purple-600';
          } else if (current >= max) {
            titleColor = 'text-blue-400';
          }
        } else if (isDestiny) {
          if (current >= max) {
            titleColor = 'text-cyan-400';
            segmentColor = 'bg-cyan-500';
          } else if (current >= max / 2) {
            titleColor = 'text-yellow-400';
          }
        }

        const totalBars = isVigor ? Math.max(current, max + tvg) : max;
        const displayedCurrent = current;

        return (
          <div key={key} className="relative flex flex-col items-center w-full gap-2 py-3">
            
            <div className="relative flex items-center justify-center w-full">
              <span className={`vital-static font-bold uppercase text-lg transition-all duration-500 ease-out ${trackingClass} ${titleColor}`}>
                {label}
              </span>
              {isVigor && (
                <label className="absolute right-0 inline-flex items-center gap-1 text-[9px] font-semibold tracking-normal text-gray-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adjustingTvg}
                    onChange={(event) => setAdjustingTvg(event.target.checked)}
                    className="h-3 w-3 rounded"
                    style={{ accentColor: '#76a5af' }}
                    aria-label="Adjust Temporary Vigor"
                  />
                  TVG
                </label>
              )}
            </div>

            <div className="vital-static flex w-full gap-1">
              {Array.from({ length: totalBars }).map((_, i) => {
                let isFilled = false;
                let isOverflowing = false;
                let isTemporary = false;

                if (isVigor && i >= max) {
                  isTemporary = true;
                  isFilled = i < max + tvg;
                } else if (isVigor && current < 0) {
                  isFilled = i >= max + current;
                } else {
                  isFilled = i < current;
                  
                  if (isStrain && i < (current - max)) isOverflowing = true;
                }

                let segmentClass = "vital-static flex-1 h-3.5 rounded-sm transition-all duration-300 ";
                
                if (isFilled) {
                  if (isTemporary) {
                    segmentClass += 'bg-[#76a5af]';
                  } else if (isOverflowing) {
                    segmentClass += current >= max * 2 ? 'bg-purple-600' : 'bg-purple-500';
                  } else {
                    segmentClass += segmentColor;
                  }
                } else {
                  segmentClass += "bg-gray-700/50"; 
                }

                return <div key={i} className={segmentClass} />;
              })}
            </div>

            <div className="flex items-center bg-gray-900 border border-gray-700 rounded-lg shadow-sm min-w-[10.5rem] w-auto h-9 mt-1 overflow-hidden">
              <button 
                onClick={() => updateTracker(isVigor && adjustingTvg ? 'tvg' : key, -1)}
                className="w-9 h-full flex items-center justify-center text-gray-400 hover:bg-gray-800 hover:text-white font-bold text-lg shrink-0 transition-colors duration-75"
              >
                −
              </button>
              
              <div className="flex-1 px-2.5 text-center font-bold text-white flex items-baseline justify-center gap-1 select-none tabular-nums whitespace-nowrap">
                <span className={`vital-static text-xl leading-none ${displayedCurrent < 0 ? 'text-red-500' : ''}`}>{displayedCurrent}</span>
                <span className="text-xs text-gray-500 font-normal leading-none">/ {max}</span>
              </div>
              
              <button 
                onClick={() => updateTracker(isVigor && adjustingTvg ? 'tvg' : key, 1)}
                className="w-9 h-full flex items-center justify-center text-gray-400 hover:bg-gray-800 hover:text-white font-bold text-lg shrink-0 transition-colors duration-75"
              >
                +
              </button>
            </div>

          </div>
        );
      })}
    </div>
  );
}