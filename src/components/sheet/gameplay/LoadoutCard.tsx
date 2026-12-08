import { useState } from 'react';
import type { Character, CharacterData, InventoryItem } from '../../../types';
import { useCompendium } from '../../../CompendiumContext';
import { equipItem, unequipSlot, equipExtraItem, unequipExtraSlot } from '../../../inventory';
import { getEquippedArmourInfo, getArmourRequiredCarry, getCharacterCarryRank, normalizeArmourCategory } from '../../../calc';
import { ARMOUR_CATEGORY_RULES } from '../../../armourCatalog';
import { KeywordText } from '../../common/KeywordText';
import CompactVitalMeter from '../../party/CompactVitalMeter';
import {
  getConstructSpec,
  getConstructState,
  updateCharacterConstructVital,
} from '../../../utils/constructs';

export default function LoadoutCard({
  char,
  patch,
  onOpenInventory,
}: {
  char: Character;
  patch: (p: Partial<CharacterData>) => void;
  onOpenInventory: () => void;
}) {
  const { getEntryByName } = useCompendium();
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [activeLoadoutTab, setActiveLoadoutTab] = useState<'combat' | 'equipment'>('combat');
  const [expandedSlot, setExpandedSlot] = useState<string | null>(null);
  const [adjustingConstructTvg, setAdjustingConstructTvg] = useState(false);

  const isMainHand2H = char.data.equipment?.mainHandMode === '2H';
  const armourInfo = getEquippedArmourInfo(char.data, getEntryByName);

  const findOwnedItem = (id: string): InventoryItem | undefined => {
    if (!id) return undefined;
    return char.data.items.find((i) => i.id === id) || char.data.possessions?.find((i) => i.id === id);
  };

  const handleConstructVitalDelta = (itemId: string, key: 'vigor' | 'tvg' | 'ap' | 'acp', delta: number) => {
    const updated = updateCharacterConstructVital(char.data, itemId, key, delta, getEntryByName);
    if (updated) {
      patch({ items: updated.nextItems });
    }
  };

  const handleDrop = (e: React.DragEvent, targetSlot: string, targetExtraIdx?: number) => {
    e.preventDefault();
    setDragOverSlot(null);
    try {
      const dataStr = e.dataTransfer.getData('application/json');
      if (!dataStr) return;
      const data = JSON.parse(dataStr);
      const { id, source, slot: sourceSlot, extraIndex: sourceExtraIdx } = data;
      
      let newData = { ...char.data };
      
      if (source === 'equipment') {
        if (sourceSlot === 'extra') {
          const res = unequipExtraSlot(newData, sourceExtraIdx);
          if (res) newData = { ...newData, ...res };
        } else {
          const res = unequipSlot(newData, sourceSlot);
          if (res) newData = { ...newData, ...res };
        }
      }

      if (targetSlot === 'extra' && targetExtraIdx !== undefined) {
        const res = equipExtraItem(newData, targetExtraIdx, id, getEntryByName);
        if (res) newData = { ...newData, ...res };
      } else if (targetSlot === 'mainHand' || targetSlot === 'offHand' || targetSlot === 'armour') {
        const itemObj = newData.items.find((i: any) => i.id === id);
        const dbItem = getEntryByName(itemObj?.name || '');
        const req = String(dbItem?.data?.req || '');
        const isHybrid = req.includes('1H/2H');
        const mode = isHybrid ? '1H' : undefined;
        
        if (targetSlot === 'offHand' && req.includes('2H') && !isHybrid) return;

        const res = equipItem(newData, targetSlot as any, id, getEntryByName, mode);
        if (res) newData = { ...newData, ...res };
      }
      
      patch(newData);
    } catch {}
  };

  const renderItemStats = (name: string, fallbackItem?: any) => {
    const dbItem = getEntryByName(name);
    const data = dbItem?.data || fallbackItem;
    if (!data) return null;
    
    const isArmour = String(data.category || fallbackItem?.category || '').toLowerCase() === 'armour';
    const armourCat = isArmour ? normalizeArmourCategory(data.subtype || fallbackItem?.subtype) : '';
    const reqCarry = isArmour ? getArmourRequiredCarry(data.subtype || fallbackItem?.subtype, data.req) : 0;
    const carryRank = getCharacterCarryRank(char.data);
    const meetsCarry = carryRank >= reqCarry;
    const combatPenalty = Math.max(0, reqCarry - carryRank);
    const reqDisplay = data.req && data.req !== '-' ? data.req : isArmour && reqCarry > 0 ? `Carry ${reqCarry}` : '';
    const resistsVal = data.resists && data.resists !== '-' ? data.resists : null;

    const stats = [];
    if (isArmour && (armourCat || data.subtype)) stats.push({ label: 'Category', value: armourCat || data.subtype, color: 'text-gray-200' });
    if (data.ap !== undefined) stats.push({ label: 'AP', value: data.ap, color: 'text-cyan-400' });
    if (resistsVal) stats.push({ label: 'Resists', value: <KeywordText text={resistsVal} mode="effect" />, color: 'text-amber-300' });
    if (reqDisplay) stats.push({ label: 'Requires', value: reqDisplay, color: isArmour && !meetsCarry ? 'rev-keep-color text-red-400' : 'text-gray-300' });
    if (data.dmg) stats.push({ label: 'Damage', value: data.dmg, color: 'text-red-400' });
    if (data.range) stats.push({ label: 'Range', value: data.range, color: 'text-green-400' });
    if (data.burden !== undefined) stats.push({ label: 'Burden', value: data.burden, color: 'text-blue-400' });
    
    return (
      <div className="pt-1">
        {stats.length > 0 && (
          <div className="flex flex-wrap justify-between gap-2 mb-2 bg-gray-900/50 p-2 rounded border border-gray-800 shadow-inner text-center">
            {stats.map((stat, idx) => (
              <div key={idx} className={`flex-1 flex flex-col items-center justify-center min-w-[60px] ${idx !== stats.length - 1 ? 'border-r border-gray-700' : ''}`}>
                <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider mb-1">{stat.label}</span>
                <span className={`text-sm font-bold ${stat.color}`}>{stat.value}</span>
              </div>
            ))}
          </div>
        )}
        {isArmour && armourCat && (
          <div className={`text-[11px] px-2.5 py-1.5 rounded border mb-2 ${
            !meetsCarry
              ? 'rev-keep-color bg-red-950/40 border-red-800/80 text-red-300'
              : 'bg-black/30 border-gray-700 text-gray-300'
          }`}>
            <div><KeywordText text={ARMOUR_CATEGORY_RULES[armourCat].summary} mode="effect" /></div>
            {!meetsCarry && (
              <div className="font-bold text-red-400 mt-0.5">
                Carry {reqCarry} unmet ({carryRank}/{reqCarry}): -{combatPenalty} combat rolls, -1 tile movement.
              </div>
            )}
          </div>
        )}
        {data.effect && data.effect !== '-' && !data.effect.startsWith('Resists ') && (
          <div className="text-xs italic text-gray-200 border-l-2 border-gray-700 pl-3 mb-1">
            <KeywordText text={data.effect} mode="effect" />
          </div>
        )}
      </div>
    );
  };

  const renderSlot = (label: string, key: string, isExtra: boolean, extraIndex?: number) => {
    const equippedId = isExtra 
      ? char.data.equipment.extra?.[extraIndex!] 
      : char.data.equipment[key as keyof typeof char.data.equipment] as string;
      
    const equippedItem = equippedId ? findOwnedItem(equippedId) : undefined;
    const equippedName = equippedItem ? (equippedItem.customName || equippedItem.name) : '';
    const constructSpec = equippedItem ? getConstructSpec(equippedItem, getEntryByName) : null;
    const constructState = equippedItem && constructSpec ? getConstructState(equippedItem, constructSpec) : null;
    const isBlocked = key === 'offHand' && isMainHand2H;
    const isArmourWarning = key === 'armour' && Boolean(armourInfo && !armourInfo.meetsCarryReq);

    return (
      <div key={key} className="flex flex-col gap-1 w-full shrink-0">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{label}</span>
        <div 
          onDragEnter={() => !isBlocked && setDragOverSlot(key)}
          onDragLeave={() => setDragOverSlot(null)}
          onDragOver={(e) => { e.preventDefault(); if (!isBlocked) setDragOverSlot(key); }}
          onDrop={(e) => !isBlocked && handleDrop(e, isExtra ? 'extra' : key, extraIndex)}
          className={`border rounded-lg overflow-hidden transition-all duration-200 ${
            isBlocked 
              ? 'bg-gray-900 border-gray-800 cursor-not-allowed opacity-50' 
              : isArmourWarning
              ? 'rev-keep-color bg-black/40 border-red-800/80 hover:border-red-600 active:opacity-60'
              : 'bg-black/40 border-gray-700 hover:border-gray-500 active:opacity-60'
          } ${dragOverSlot === key ? 'ring-2 ring-red-500 bg-white/10 border-red-500' : ''}`}
          draggable={!!equippedId && !isBlocked}
          onDragStart={(e) => {
            if (equippedId && !isBlocked) {
              e.dataTransfer.setData('application/json', JSON.stringify({ 
                id: equippedId, 
                source: 'equipment', 
                slot: isExtra ? 'extra' : key,
                extraIndex
              }));
            }
          }}
        >
          <div 
            className={`flex justify-between items-center p-2 select-none transition-all duration-75 ${equippedId && !isBlocked ? 'cursor-pointer hover:bg-white/5' : ''}`}
            onClick={() => {
              if (equippedId && !isBlocked) {
                setAdjustingConstructTvg(false);
                setExpandedSlot(key);
              } else if (!equippedId && !isBlocked) {
                onOpenInventory();
              }
            }}
          >
            <span className={`text-sm truncate pr-2 ${equippedId && !isBlocked ? 'text-gray-200 font-bold' : 'text-gray-500 italic'}`}>
              {isBlocked ? 'Blocked (2H)' : equippedId ? equippedName : '— Empty —'}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {constructSpec && constructState && !isBlocked && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/80 text-cyan-300 tabular-nums">
                  VG {constructState.vigor}{constructState.tvg > 0 ? `+${constructState.tvg}` : ''}/{constructSpec.vigorMax} · AP {constructState.ap}/{constructSpec.apMax}
                </span>
              )}
              {key === 'armour' && armourInfo && (
                <>
                  {!armourInfo.meetsCarryReq && (
                    <span className="rev-keep-color text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-950/70 border border-red-800 text-red-300">
                      Carry {armourInfo.requiredCarry}
                    </span>
                  )}
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/80 text-cyan-300">
                    AP {armourInfo.ap}
                  </span>
                </>
              )}
              {!isBlocked && <span className="text-gray-500 text-[10px] shrink-0">▼</span>}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const resolveExpandedSlot = () => {
    if (!expandedSlot) return null;
    let equippedId = '';
    let label = '';

    if (expandedSlot === 'mainHand') { equippedId = char.data.equipment.mainHand; label = 'Main Hand'; }
    else if (expandedSlot === 'offHand') { equippedId = char.data.equipment.offHand; label = 'Off Hand'; }
    else if (expandedSlot === 'armour') { equippedId = char.data.equipment.armour; label = 'Armour'; }
    else if (expandedSlot.startsWith('extra-')) {
      const idx = parseInt(expandedSlot.split('-')[1], 10);
      equippedId = char.data.equipment.extra?.[idx] || '';
      label = `Equipment ${idx + 1}`;
    }

    if (!equippedId) return null;
    const item = findOwnedItem(equippedId);
    if (!item) return null;
    const constructSpec = getConstructSpec(item, getEntryByName);
    return { equippedId, label, item, constructSpec };
  };

  const expandedInfo = resolveExpandedSlot();

  if (expandedInfo?.constructSpec) {
    const { item, label, constructSpec } = expandedInfo;
    const cState = getConstructState(item, constructSpec);
    const acpCur = cState.acp ?? 0;
    const acpMaxVal = Math.max(3, constructSpec.acpMax ?? 3);
    const rangeVal = constructSpec.range || 'C';
    return (
      <div className="bg-gray-800 border border-gray-700 rounded-xl shadow-sm p-3 flex flex-col justify-between gap-2 h-full animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-2 border-b border-gray-700/80 pb-1.5 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{label}</span>
              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800/80 text-cyan-300">
                Construct
              </span>
            </div>
            <h3 className="text-base font-bold text-gray-100 truncate mt-0.5">
              {item.customName || item.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => { setExpandedSlot(null); setAdjustingConstructTvg(false); }}
            className="text-gray-300 hover:text-white text-xs font-bold px-2.5 py-1 bg-black/40 rounded border border-gray-600 transition-colors shrink-0"
          >
            Close
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 bg-gray-900/60 border border-gray-700/80 rounded-lg px-1.5 py-1 text-center shrink-0">
          <div className="flex flex-col items-center justify-center border-r border-gray-700/70">
            <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">EVA</span>
            <span className="text-xs sm:text-sm font-bold text-cyan-300">{constructSpec.eva}</span>
          </div>
          <div className="flex flex-col items-center justify-center border-r border-gray-700/70">
            <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">DMG</span>
            <span className="text-xs sm:text-sm font-bold text-red-400">{constructSpec.dmg}</span>
          </div>
          <div className="flex flex-col items-center justify-center border-r border-gray-700/70">
            <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">Range</span>
            <span className="text-xs sm:text-sm font-bold text-green-400">{rangeVal}</span>
          </div>
          <div className="flex flex-col items-center justify-center">
            <span className="text-[9px] font-bold text-gray-500 uppercase tracking-wider">MOV</span>
            <span className="text-xs sm:text-sm font-bold text-emerald-300">{constructSpec.mov} tiles</span>
          </div>
        </div>

        <div className="bg-black/30 border border-gray-700/80 rounded-lg px-2.5 py-1.5 flex flex-col gap-1.5 shrink-0">
          <CompactVitalMeter
            kind="vigor"
            label="VG"
            current={cState.vigor}
            max={constructSpec.vigorMax}
            temporaryVigor={cState.tvg}
            barHeightClass="h-1.5"
            leftExtra={
              <label className="inline-flex items-center gap-1 text-[9px] font-semibold text-gray-400 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={adjustingConstructTvg}
                  onChange={(event) => setAdjustingConstructTvg(event.target.checked)}
                  className="h-3 w-3 rounded"
                  style={{ accentColor: '#76a5af' }}
                  aria-label="Adjust Construct Temporary Vigor"
                />
                TVG
              </label>
            }
            rightExtra={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, adjustingConstructTvg ? 'tvg' : 'vigor', -1)}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Decrease construct vigor"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, adjustingConstructTvg ? 'tvg' : 'vigor', 1)}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Increase construct vigor"
                >
                  +
                </button>
              </div>
            }
          />

          <CompactVitalMeter
            kind="ap"
            label="AP"
            subtitle="Armour"
            current={cState.ap}
            max={Math.max(1, constructSpec.apMax)}
            barHeightClass="h-1.5"
            rightExtra={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, 'ap', -1)}
                  disabled={cState.ap <= 0}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 disabled:opacity-40 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Decrease construct armour points"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, 'ap', 1)}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Increase construct armour points"
                >
                  +
                </button>
              </div>
            }
          />

          <div className="flex items-center justify-between gap-2 border-t border-gray-700/60 pt-1 text-[11px] leading-none">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold uppercase tracking-wider text-gray-200">ACP</span>
              <span className="text-[10px] text-gray-400">Action Pts</span>
              <span
                className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                  acpCur > 0
                    ? 'bg-cyan-950/60 border-cyan-800/80 text-cyan-300'
                    : 'bg-black/40 border-gray-700 text-gray-400'
                }`}
              >
                {acpCur > 0 ? 'Granted' : 'Spent'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="font-bold tabular-nums text-gray-100">
                {acpCur}<span className="font-normal text-gray-500">/{acpMaxVal}</span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, 'acp', -1)}
                  disabled={acpCur <= 0}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 disabled:opacity-40 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Spend construct action point"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => handleConstructVitalDelta(item.id, 'acp', 1)}
                  disabled={acpCur >= acpMaxVal}
                  className="w-5 h-5 rounded border border-gray-700 bg-gray-900 hover:bg-gray-800 disabled:opacity-40 text-gray-300 font-bold text-xs flex items-center justify-center"
                  aria-label="Grant construct action point"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1 shrink-0">
          <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Abilities</span>
          {constructSpec.abilities.map((ability) => (
            <div
              key={ability.name}
              className="bg-black/35 border border-gray-700/80 rounded-lg px-2.5 py-1.5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-gray-100">{ability.name}</span>
                <span className="text-[10px] font-semibold text-gray-400 shrink-0">
                  {ability.type} · Range {ability.range || rangeVal} · {ability.snCost} SN · {ability.dmg} DMG · {ability.acc} ACC
                </span>
              </div>
              <div className="text-xs text-gray-200 mt-0.5 leading-snug">
                <span className="font-semibold text-gray-400">Effect: </span>
                <KeywordText text={ability.effect} mode="effect" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const renderExpandedView = () => {
    if (!expandedInfo || expandedInfo.constructSpec) return null;
    const { label, item } = expandedInfo;

    return (
      <div className="absolute inset-0 z-10 bg-gray-800 border border-gray-700 rounded-lg p-3 animate-in fade-in zoom-in-95 duration-200 flex flex-col shadow-lg">
        <div className="flex justify-between items-center mb-2 shrink-0">
          <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{label}</span>
          <button onClick={() => setExpandedSlot(null)} className="text-gray-400 hover:text-white text-xs px-2 py-1 bg-black/40 rounded border border-gray-600 transition-colors">Close</button>
        </div>
        <h3 className="text-sm font-bold text-gray-200 mb-1 truncate shrink-0">{item.customName || item.name}</h3>
        <div className="flex-1 overflow-hidden">
          {renderItemStats(item.name, item)}
        </div>
      </div>
    );
  };

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-xl shadow-sm p-4 flex flex-col h-full overflow-hidden">
      <div className="border-b border-gray-700 pb-3 mb-3 shrink-0 flex justify-between items-center">
        <h2 className="text-xl font-spectral first-letter:text-[1.2em] first-letter:text-red-500 truncate text-gray-200">Loadout</h2>
        <button onClick={onOpenInventory} className="text-xs font-bold text-gray-300 bg-gray-800 hover:bg-gray-700 border border-gray-600 px-3 py-1.5 rounded transition-colors active:opacity-60">
          Open Inventory
        </button>
      </div>

      <div className="flex gap-2 mb-3 shrink-0">
        <button 
          onClick={() => { setActiveLoadoutTab('combat'); setExpandedSlot(null); }}
          className={`flex-1 text-center py-1.5 text-xs font-bold uppercase tracking-wider rounded-md border transition-all duration-75 ${
            activeLoadoutTab === 'combat' 
              ? 'bg-red-900/30 text-red-200 border-red-700' 
              : 'rev-tab-inactive bg-black/20 text-gray-500 border-transparent hover:bg-white/5'
          }`}
        >
          Combat
        </button>
        <button 
          onClick={() => { setActiveLoadoutTab('equipment'); setExpandedSlot(null); }}
          className={`flex-1 text-center py-1.5 text-xs font-bold uppercase tracking-wider rounded-md border transition-all duration-75 ${
            activeLoadoutTab === 'equipment' 
              ? 'bg-red-900/30 text-red-200 border-red-700' 
              : 'rev-tab-inactive bg-black/20 text-gray-500 border-transparent hover:bg-white/5'
          }`}
        >
          Equipment
        </button>
      </div>
      
      <div className="relative w-full h-[220px]">
        <div className={`w-full h-full overflow-y-auto custom-scrollbar pr-1 transition-all duration-200 ${expandedSlot ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
          {activeLoadoutTab === 'combat' && (
            <div className="flex flex-col gap-2 animate-in fade-in duration-200">
              {renderSlot('Main Hand', 'mainHand', false)}
              {renderSlot('Off Hand', 'offHand', false)}
              {renderSlot('Armour', 'armour', false)}
            </div>
          )}

          {activeLoadoutTab === 'equipment' && (
            <div className="flex flex-col gap-2 animate-in fade-in duration-200">
              {(char.data.equipment.extra || []).map((_, idx) => 
                renderSlot(`Equipment ${idx + 1}`, `extra-${idx}`, true, idx)
              )}
              <button 
                onClick={() => patch({ equipment: { ...char.data.equipment, extra: [...(char.data.equipment.extra || []), ''] } })} 
                className="border border-dashed border-gray-600 px-3 py-2 text-xs rounded-lg hover:bg-white/5 text-gray-400 font-medium transition-colors mt-1"
              >
                + Add Equipment Slot
              </button>
            </div>
          )}
        </div>
        {renderExpandedView()}
      </div>
    </div>
  );
}