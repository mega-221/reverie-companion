import type { Character } from '../../../types';
import { useCompendium } from '../../../CompendiumContext';
import { 
  ATTRIBUTE_DESCRIPTIONS, SKILL_GROUPS, 
  SPECIAL_SKILL_DESCRIPTIONS, Tooltip, getMinSkillRank,
  type LevelUpTarget 
} from '../utils';
import {
  getAttributeInjuryPenalty,
  getBurdenPenalty,
  isAttributeAffectedByBurden,
} from '../../../calc';
import { useConfirm } from '../ConfirmDialog';
import { getSignatureSkills, isSkillInspired, getSkillMaxRank } from '../progression/progressionData';
import type { DragSkillTarget } from '../Header';

export default function SpecialSkillsCard({ 
  char, setLevelUpTarget, setIsSpecialSkillModalOpen, setModalSpecialSkillIndex, patch, dragHoverSkill
}: { 
  char: Character, 
  setLevelUpTarget: (t: LevelUpTarget) => void, 
  setIsSpecialSkillModalOpen: (b: boolean) => void, 
  setModalSpecialSkillIndex: (i: number) => void, 
  patch: (p: any) => void,
  dragHoverSkill?: DragSkillTarget | null
}) {
  const { getEntryByName } = useCompendium();
  const { askConfirm, confirmDialog } = useConfirm();
  const hasOrigin = !!char.data.identity.origin;
  const globalBurdenPenalty = getBurdenPenalty(char.data, getEntryByName);

  const handleDelete = async (index: number, skillName: string) => {
    const ok = await askConfirm({
      title: 'Remove Special Skill',
      message: `Are you sure you want to delete ${skillName || 'this special skill'}? Any invested XP will be refunded.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;

    patch({
      specialSkills: char.data.specialSkills.filter((_, j) => j !== index),
    });
  };

  return (
    <div className="relative h-full">
      {confirmDialog}
      
      {/* Origin Missing Overlay */}
      {!hasOrigin && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none">
          <div className="rev-keep-color bg-red-950/90 border border-red-900 text-red-200 font-bold text-sm px-4 py-2 rounded-lg shadow-xl animate-in fade-in zoom-in-95 duration-200">
            Select an Origin to unlock skills.
          </div>
        </div>
      )}

      <div className={`sheet-panel p-3 sm:p-4 h-full flex flex-col transition-all duration-200 ${!hasOrigin ? 'opacity-50 grayscale' : ''}`}>
        
        <div className="flex justify-between items-center border-b border-gray-700 pb-3 mb-3 shrink-0">
          <h2 className="text-xl font-spectral first-letter:text-[1.2em] first-letter:text-red-500 truncate text-gray-200">Special Skills</h2>
        </div>

        <div className="flex flex-col gap-2 flex-1">
          {Array.from({ length: 5 }).map((_, i) => {
            const s = char.data.specialSkills[i];
            
            if (!s) {
              return (
                <button 
                  key={i} 
                  onClick={() => {
                    setModalSpecialSkillIndex(char.data.specialSkills.length);
                    setIsSpecialSkillModalOpen(true);
                  }} 
                  disabled={!hasOrigin}
                  className={`flex-1 w-full min-h-[38px] border border-dashed border-gray-600 rounded-lg text-gray-500 font-medium text-sm flex items-center justify-center transition-colors ${hasOrigin ? 'hover:bg-white/5' : 'cursor-not-allowed'}`}
                >
                  + add special skill
                </button>
              );
            }

            const compendiumEntry = getEntryByName(s.name);
            const attr = compendiumEntry?.data?.attribute || 'grt'; 
            const originMin = getMinSkillRank(s.name, char);
            const attrVal = char.data.attributes[attr as keyof typeof char.data.attributes];
            const maxSkill = getSkillMaxRank(s.name, attrVal, originMin, char.data);
            const isSignature = getSignatureSkills(char.data).has(s.name);
            const isInspired = isSkillInspired(s.name, char.data);

            const currentRank = s.rank ?? 0;
            const injuryPenalty = getAttributeInjuryPenalty(char.data.trackers.injuries, attr.toUpperCase());
            const burdenPenalty = isAttributeAffectedByBurden(attr) ? globalBurdenPenalty : 0;
            const totalPenalty = injuryPenalty + burdenPenalty;
            const baseRank = Math.max(originMin, currentRank);
            const isPenalizedOrNegative = totalPenalty > 0 || baseRank < 0;

            const isDragHover =
              Boolean(s.name) &&
              dragHoverSkill?.kind === 'special' &&
              dragHoverSkill?.name === s.name;

            return (
              <div
                key={i}
                data-roll-skill={s.name ? 'true' : undefined}
                data-roll-skill-kind={s.name ? 'special' : undefined}
                data-roll-skill-name={s.name || undefined}
                className={`flex-1 flex items-center justify-between gap-1.5 sm:gap-2 w-full min-w-0 bg-black/20 border rounded-lg px-2 py-1 min-h-[38px] transition-all ${
                  isDragHover
                    ? 'border-emerald-400 ring-2 ring-emerald-400 bg-emerald-500/20 shadow-[0_0_16px_rgba(16,185,129,0.35)]'
                    : 'border-gray-700'
                }`}
              >
                
                <div className="flex-1 min-w-0 flex items-center gap-1">
                  <Tooltip text={SPECIAL_SKILL_DESCRIPTIONS[s.name] || ''} className="w-fit max-w-full min-w-0" noBorder disabled={!hasOrigin}>
                    <span className="block truncate text-sm sm:text-base font-medium text-gray-200">{s.name || "— Select Skill —"}</span>
                  </Tooltip>
                </div>

                <div className="flex items-center shrink-0 gap-1.5 sm:gap-2">
                  <Tooltip text={ATTRIBUTE_DESCRIPTIONS[attr as keyof typeof ATTRIBUTE_DESCRIPTIONS]} noBorder className="w-fit shrink-0" disabled={!hasOrigin}>
                    <span className={`text-[8px] sm:text-[9px] font-bold uppercase ${SKILL_GROUPS[attr as keyof typeof SKILL_GROUPS].color} border border-current px-1 py-0.5 rounded leading-none`}>{attr.toUpperCase()}</span>
                  </Tooltip>
                  
                  {(() => {
                    const rankOutlineClass = isSignature
                      ? 'border-cyan-400'
                      : isInspired
                      ? 'border-yellow-500'
                      : isPenalizedOrNegative
                      ? 'border-red-900'
                      : 'border-gray-700';
                    const rankHoverClass = !hasOrigin
                      ? 'cursor-not-allowed'
                      : isSignature
                      ? 'hover:border-cyan-300'
                      : isInspired
                      ? 'hover:border-yellow-400'
                      : 'hover:border-red-500';
                    return (
                      <div className="flex items-center gap-1 sm:gap-2">
                        <span className="text-gray-500 font-bold text-xs sm:text-sm">+</span>
                        <button 
                          onClick={() => setLevelUpTarget({ type: 'specialSkill', index: i })} 
                          disabled={!hasOrigin}
                          className={`border bg-black/40 p-0.5 sm:p-1 w-8 sm:w-10 h-7 sm:h-8 flex items-center justify-center rounded shadow-inner focus:outline-none font-bold text-sm sm:text-base transition-colors ${
                            isPenalizedOrNegative ? 'rev-keep-color text-red-500' : 'text-white'
                          } ${rankOutlineClass} ${rankHoverClass}`}
                        >
                          {baseRank}
                        </button>
                        <span className="text-gray-500 text-[11px] sm:text-xs font-bold w-4 sm:w-5 text-right whitespace-nowrap">/ {maxSkill}</span>
                      </div>
                    );
                  })()}

                  <div className="flex items-center gap-0 sm:gap-0.5 border-l border-gray-700 pl-1.5 sm:pl-2 ml-0.5">
                    <button
                      onClick={() => {
                        if (originMin > 0 || !hasOrigin) return;
                        setModalSpecialSkillIndex(i);
                        setIsSpecialSkillModalOpen(true);
                      }}
                      disabled={originMin > 0 || !hasOrigin}
                      className={`rev-icon-btn !w-6 !h-6 sm:!w-7 sm:!h-7 rev-icon-btn-edit text-xs sm:text-sm ${originMin === 0 && hasOrigin ? '' : 'cursor-not-allowed opacity-50'}`}
                      title="Replace Skill"
                    >
                      ✎
                    </button>
                    <button
                      className={`rev-icon-btn !w-6 !h-6 sm:!w-7 sm:!h-7 rev-icon-btn-danger text-base sm:text-lg ${originMin === 0 && hasOrigin ? '' : 'cursor-not-allowed opacity-50'}`}
                      disabled={originMin > 0 || !hasOrigin}
                      onClick={() => handleDelete(i, s.name)}
                      title="Remove Skill"
                    >
                      ×
                    </button>
                  </div>
                </div>

              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}