import type { Character } from '../../types';
import { useCompendium } from '../../CompendiumContext';
import {
  accuracyBonus,
  apMax,
  burdenMax,
  calculateBurden,
  dpMax,
  evasion,
  getAttributeInjuryPenalty,
  getBurdenPenalty,
  getEquippedArmourInfo,
  movementTiles,
  strainMax,
  vigorMax,
} from '../../calc';
import {
  ATTRIBUTE_KEYS,
  ATTRIBUTE_NAMES,
  CORE_SKILLS,
  SKILL_GROUPS,
} from '../../constants/reverie';
import { calculateTierFromLevel, getSpendableXp } from './progression/progressionData';

function formatItemLabel(name: string, customName?: string): string {
  return customName?.trim() ? `${customName.trim()} (${name})` : name;
}

export default function PrintCharacterSheet({ char }: { char: Character }) {
  const { getEntryByName } = useCompendium();
  const data = char.data;

  const level = Math.max(0, data.progression?.level ?? 0);
  const tier = calculateTierFromLevel(level);
  const spendableXp = getSpendableXp(data);

  const vMax = vigorMax(data);
  const sMax = strainMax(data);
  const dMax = dpMax(data);
  const aMax = apMax(data, getEntryByName);
  const maxBrd = burdenMax(data);
  const curBrd = calculateBurden(data, getEntryByName);
  const brdPen = getBurdenPenalty(data, getEntryByName);
  const armourInfo = getEquippedArmourInfo(data, getEntryByName);

  const accVal = (data.trackers.acc || 0) + accuracyBonus(data) - brdPen - (armourInfo?.combatRollPenalty ?? 0);
  const evaVal = evasion(data);
  const movVal = movementTiles(data, getEntryByName);

  const findItem = (id: string) =>
    data.items.find((i) => i.id === id) || data.possessions.find((i) => i.id === id);

  const mainHandItem = data.equipment?.mainHand ? findItem(data.equipment.mainHand) : undefined;
  const offHandItem = data.equipment?.offHand ? findItem(data.equipment.offHand) : undefined;
  const armourItem = data.equipment?.armour ? findItem(data.equipment.armour) : undefined;
  const extraItems = (data.equipment?.extra || []).map(findItem).filter(Boolean);

  const activeAspects = (data.aspects || []).filter((a) => a.name?.trim());
  const journalEntries = (data.journal || []).filter((j) => j.title?.trim() || j.content?.trim());

  return (
    <div className="rev-print-sheet hidden print:block text-black bg-white p-0 text-[11px] leading-snug">
      {/* Header */}
      <div className="border-b-2 border-gray-800 pb-2 mb-3 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-spectral font-bold tracking-tight text-black">
            {char.name || 'Unnamed Character'}
          </h1>
          <p className="text-xs text-gray-700 mt-0.5">
            {[
              data.identity.origin || 'No Origin',
              data.identity.className || 'No Class',
              data.identity.path || null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex items-center gap-4 text-right text-xs font-bold">
          <div>Tier {tier}</div>
          <div>Level {level}</div>
          <div>XP {spendableXp}/{data.progression?.xp ?? 0}</div>
        </div>
      </div>

      {data.identity.quote?.trim() && (
        <blockquote className="border-l-2 border-gray-500 pl-2.5 italic text-gray-700 mb-3">
          “{data.identity.quote.trim()}”
        </blockquote>
      )}

      {/* Vitals & Combat Metrics */}
      <div className="grid grid-cols-2 gap-3 mb-3 rev-print-avoid-break">
        <div className="border border-gray-400 rounded p-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1.5">
            Vitals
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">Vigor</div>
              <div className="font-bold text-sm">{data.trackers.vigor}/{vMax}</div>
              {(data.trackers.tvg || 0) > 0 && (
                <div className="text-[9px] text-gray-600">+{data.trackers.tvg} TVG</div>
              )}
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">Strain</div>
              <div className="font-bold text-sm">{data.trackers.strain}/{sMax}</div>
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">Destiny</div>
              <div className="font-bold text-sm">{data.trackers.dp}/{dMax}</div>
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">Armour (AP)</div>
              <div className="font-bold text-sm">{data.trackers.ap ?? 0}/{aMax}</div>
            </div>
          </div>
        </div>

        <div className="border border-gray-400 rounded p-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1.5">
            Combat &amp; Attributes
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center mb-1.5">
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">ACC</div>
              <div className="font-bold">{accVal >= 0 ? `+${accVal}` : accVal}</div>
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">EVA</div>
              <div className="font-bold">{evaVal}</div>
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">MOV</div>
              <div className="font-bold">{movVal}</div>
            </div>
            <div className="border border-gray-300 rounded p-1">
              <div className="text-[9px] uppercase text-gray-600">Burden</div>
              <div className="font-bold">{curBrd}/{maxBrd}</div>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center">
            {ATTRIBUTE_KEYS.map((attr) => {
              const base = data.attributes[attr] ?? 1;
              const pen = getAttributeInjuryPenalty(data.trackers.injuries || [], attr);
              return (
                <div key={attr} className="bg-gray-100 rounded py-0.5 px-1">
                  <span className="text-[9px] font-bold uppercase">{ATTRIBUTE_NAMES[attr]}: </span>
                  <span className="font-bold">{Math.max(1, base - pen)}</span>
                  {pen > 0 && <span className="text-[9px] text-gray-600"> ({base}-{pen})</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Skills */}
      <div className="grid grid-cols-2 gap-3 mb-3 rev-print-avoid-break">
        <div className="border border-gray-400 rounded p-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1.5">
            Core Skills
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
            {ATTRIBUTE_KEYS.map((attr) => (
              <div key={attr} className="mb-1">
                <div className="text-[9px] font-bold uppercase text-gray-700 border-b border-gray-300">
                  {ATTRIBUTE_NAMES[attr]}
                </div>
                {SKILL_GROUPS[attr].skills.map((sk) => {
                  const rank = data.skills?.[sk] ?? 0;
                  const inspired = data.identity?.inspirations?.includes(sk);
                  return (
                    <div key={sk} className="flex justify-between text-[10px]">
                      <span>
                        {sk}
                        {inspired ? ' ★' : ''}
                      </span>
                      <span className="font-bold tabular-nums">{rank}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Special Skills
            </div>
            {(data.specialSkills || []).length === 0 ? (
              <div className="text-gray-500 italic">None</div>
            ) : (
              <div className="space-y-0.5">
                {data.specialSkills.map((sk, idx) => (
                  <div key={`${sk.name}-${idx}`} className="flex justify-between">
                    <span>
                      {sk.name} ({ATTRIBUTE_NAMES[sk.attribute as keyof typeof ATTRIBUTE_NAMES] || sk.attribute.toUpperCase()})
                      {data.identity?.inspirations?.includes(sk.name) ? ' ★' : ''}
                    </span>
                    <span className="font-bold tabular-nums">{sk.rank}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Disciplines
            </div>
            {(data.disciplines || []).filter(Boolean).length === 0 ? (
              <div className="text-gray-500 italic">None</div>
            ) : (
              <div>{(data.disciplines || []).filter(Boolean).join(', ')}</div>
            )}
          </div>

          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Loadout
            </div>
            <div className="space-y-0.5 text-[10px]">
              <div>
                <strong>Main Hand{data.equipment?.mainHandMode ? ` (${data.equipment.mainHandMode})` : ''}:</strong>{' '}
                {mainHandItem ? formatItemLabel(mainHandItem.name, mainHandItem.customName) : '—'}
              </div>
              <div>
                <strong>Off Hand:</strong>{' '}
                {offHandItem ? formatItemLabel(offHandItem.name, offHandItem.customName) : '—'}
              </div>
              <div>
                <strong>Armour:</strong>{' '}
                {armourItem ? formatItemLabel(armourItem.name, armourItem.customName) : '—'}
              </div>
              {extraItems.length > 0 && (
                <div>
                  <strong>Extra:</strong>{' '}
                  {extraItems.map((it) => formatItemLabel(it!.name, it!.customName)).join(', ')}
                </div>
              )}
            </div>
          </div>

          {(data.trackers.injuries || []).length > 0 && (
            <div className="border border-gray-400 rounded p-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
                Injuries
              </div>
              {data.trackers.injuries.map((inj, idx) => (
                <div key={idx} className="text-[10px]">
                  <strong>{inj.name}</strong> (Sev {inj.severity}, {inj.weeksLeft}w) — {inj.affectedAttributes.join(', ')}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Abilities */}
      {(data.abilities || []).length > 0 && (
        <div className="border border-gray-400 rounded p-2 mb-3 rev-print-avoid-break">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1.5">
            Abilities ({data.abilities.length})
          </div>
          <div className="grid grid-cols-2 gap-2">
            {data.abilities.map((ab, idx) => {
              const entry = getEntryByName(ab.name);
              const meta = [
                ab.equipped ? 'Equipped' : 'Unequipped',
                entry?.data?.type,
                entry?.data?.speed,
                entry?.data?.sn_cost ? `${entry.data.sn_cost} SN` : null,
                entry?.data?.range,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <div key={`${ab.name}-${idx}`} className="border border-gray-300 rounded p-1.5">
                  <div className="flex justify-between gap-2 font-bold">
                    <span>{ab.name}</span>
                    <span className="text-[9px] font-normal text-gray-600">{meta}</span>
                  </div>
                  {entry?.data?.description && (
                    <p className="text-[10px] text-gray-700 mt-0.5">{entry.data.description}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Inventory & Possessions */}
      {(data.items.length > 0 || data.possessions.length > 0) && (
        <div className="grid grid-cols-2 gap-3 mb-3 rev-print-avoid-break">
          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Inventory ({data.items.length})
            </div>
            {data.items.length === 0 ? (
              <div className="text-gray-500 italic">Empty</div>
            ) : (
              <ul className="space-y-0.5 text-[10px]">
                {data.items.map((it) => (
                  <li key={it.id}>
                    {it.qty > 1 ? `${it.qty}× ` : ''}
                    {formatItemLabel(it.name, it.customName)}
                    {it.dmg ? ` [DMG ${it.dmg}]` : ''}
                    {it.ap ? ` [AP ${it.ap}]` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Possessions ({data.possessions.length})
            </div>
            {data.possessions.length === 0 ? (
              <div className="text-gray-500 italic">None</div>
            ) : (
              <ul className="space-y-0.5 text-[10px]">
                {data.possessions.map((it) => (
                  <li key={it.id}>
                    {it.qty > 1 ? `${it.qty}× ` : ''}
                    {formatItemLabel(it.name, it.customName)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Narrative: Convictions, Failings, Aspects, Relationships */}
      <div className="grid grid-cols-2 gap-3 mb-3 rev-print-avoid-break">
        <div className="border border-gray-400 rounded p-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
            Convictions &amp; Failings
          </div>
          {data.convictions.length === 0 ? (
            <div className="text-gray-500 italic">None</div>
          ) : (
            <div className="space-y-1.5">
              {data.convictions.map((c, idx) => {
                const f = data.failings.find((fail) => fail.convictionIndex === idx);
                return (
                  <div key={idx} className="border-b border-gray-200 pb-1 last:border-b-0 last:pb-0">
                    <div className="font-bold">
                      {c.name || 'Unnamed Conviction'} {c.season ? `(${c.season})` : ''} — Rank {c.rank}
                    </div>
                    {c.statement && <div className="text-[10px] italic text-gray-700">{c.statement}</div>}
                    {f?.name && (
                      <div className="text-[10px] mt-0.5">
                        <strong>Failing:</strong> {f.name} (Rank {f.rank})
                        {f.statement ? ` — ${f.statement}` : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="border border-gray-400 rounded p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
              Aspects
            </div>
            {activeAspects.length === 0 ? (
              <div className="text-gray-500 italic">None</div>
            ) : (
              <ul className="space-y-0.5">
                {activeAspects.map((asp) => (
                  <li key={asp.id} className={asp.abandoned ? 'line-through text-gray-500' : ''}>
                    {asp.name}
                    {asp.abandoned ? ' (Abandoned)' : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(data.relationships || []).length > 0 && (
            <div className="border border-gray-400 rounded p-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
                Relationships
              </div>
              <div className="space-y-1">
                {data.relationships.map((rel) => (
                  <div key={rel.id} className="text-[10px]">
                    <strong>{rel.name}</strong>
                    {rel.role || rel.faction ? ` (${[rel.role, rel.faction].filter(Boolean).join(', ')})` : ''}
                    {rel.description ? `: ${rel.description}` : ''}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Journal */}
      {journalEntries.length > 0 && (
        <div className="border border-gray-400 rounded p-2 rev-print-avoid-break">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-600 mb-1">
            Journal
          </div>
          <div className="space-y-1.5">
            {journalEntries.slice(0, 10).map((entry) => (
              <div key={entry.id} className="border-b border-gray-200 pb-1 last:border-b-0 last:pb-0">
                <div className="font-bold">
                  {entry.title || 'Untitled Entry'}
                  {entry.inUniverseDate ? ` · ${entry.inUniverseDate}` : ''}
                </div>
                {entry.content && <p className="text-[10px] whitespace-pre-wrap text-gray-700">{entry.content}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Keep reference to CORE_SKILLS to satisfy any static usage */}
      <div className="hidden" aria-hidden="true">{CORE_SKILLS.length}</div>
    </div>
  );
}
