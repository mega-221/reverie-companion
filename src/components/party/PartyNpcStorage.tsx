import { useEffect, useMemo, useState } from 'react';
import type { CustomNpc, PartyNpcVitalsSyncPayload } from '../../types';
import CompactVitalMeter from './CompactVitalMeter';
import { useConfirm } from '../sheet/ConfirmDialog';
import {
  createPartyNpc,
  ensureNpcTrackers,
  loadNpcs,
  loadPartyNpcs,
  syncDeletePartyNpcFromCloud,
  syncLoadNpcsFromCloud,
  syncLoadPartyNpcsFromCloud,
  syncUpsertPartyNpcToCloud,
} from '../../utils/npcStorage';

export default function PartyNpcStorage({
  partyId,
  userId,
  onBroadcastNpcVitals,
}: {
  partyId: string;
  userId: string;
  onBroadcastNpcVitals: (payload: PartyNpcVitalsSyncPayload) => void;
}) {
  const { askConfirm, confirmDialog } = useConfirm();
  const [partyNpcs, setPartyNpcs] = useState<CustomNpc[]>(() => loadPartyNpcs(partyId));
  const [personalNpcs, setPersonalNpcs] = useState<CustomNpc[]>(() => loadNpcs(userId));
  const [selectedId, setSelectedId] = useState<string | null>(() => loadPartyNpcs(partyId)[0]?.id ?? null);
  const [searchTerm, setSearchTerm] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [tvgMode, setTvgMode] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const localParty = loadPartyNpcs(partyId);
    setPartyNpcs(localParty);
    setSelectedId((prev) =>
      prev && localParty.some((n) => n.id === prev) ? prev : (localParty[0]?.id ?? null)
    );

    syncLoadPartyNpcsFromCloud(userId, partyId).then((res) => {
      if (cancelled) return;
      setPartyNpcs(res.npcs);
      setSelectedId((prev) =>
        prev && res.npcs.some((n) => n.id === prev) ? prev : (res.npcs[0]?.id ?? null)
      );
      if (res.error) setSyncNotice(res.error);
    });

    syncLoadNpcsFromCloud(userId).then((res) => {
      if (!cancelled) setPersonalNpcs(res.npcs);
    });

    return () => {
      cancelled = true;
    };
  }, [partyId, userId]);

  const selectedNpc = useMemo(
    () => partyNpcs.find((n) => n.id === selectedId) ?? null,
    [partyNpcs, selectedId]
  );

  const filteredNpcs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return partyNpcs;
    return partyNpcs.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.role.toLowerCase().includes(q) ||
        n.className.toLowerCase().includes(q)
    );
  }, [partyNpcs, searchTerm]);

  const emitNpcVitals = (npc: CustomNpc) => {
    const ensured = ensureNpcTrackers(npc);
    const t = ensured.trackers!;
    onBroadcastNpcVitals({
      npc_id: ensured.id,
      party_id: partyId,
      name: ensured.name,
      vigor: t.vigor,
      tvg: t.tvg,
      vigorMax: ensured.stats.vigorMax,
      strain: t.strain,
      strainMax: Math.max(1, ensured.stats.strainMax),
      dp: t.dp,
      dpMax: Math.max(0, ensured.stats.dpMax),
      ap: t.ap,
      apMax: Math.max(0, ensured.stats.apMax),
      updated_at: ensured.updatedAt,
    });
  };

  const persistNpc = (nextNpc: CustomNpc) => {
    const updated = ensureNpcTrackers({
      ...nextNpc,
      partyId,
      updatedAt: new Date().toISOString(),
    });
    setPartyNpcs((prev) => {
      const exists = prev.some((n) => n.id === updated.id);
      return exists ? prev.map((n) => (n.id === updated.id ? updated : n)) : [updated, ...prev];
    });
    emitNpcVitals(updated);
    void syncUpsertPartyNpcToCloud(userId, partyId, updated).then((res) => {
      if (res.error) setSyncNotice(res.error);
      else setSyncNotice(null);
    });
  };

  const handleCreateNpc = () => {
    const created = createPartyNpc(partyId, { name: 'New Party NPC' });
    setPartyNpcs((prev) => [created, ...prev]);
    setSelectedId(created.id);
    emitNpcVitals(created);
    void syncUpsertPartyNpcToCloud(userId, partyId, created);
  };

  const handleImportFromLibrary = (source: CustomNpc) => {
    const cloned = createPartyNpc(partyId, {
      ...source,
      id: undefined,
      partyId,
    });
    setPartyNpcs((prev) => [cloned, ...prev]);
    setSelectedId(cloned.id);
    setImportOpen(false);
    emitNpcVitals(cloned);
    void syncUpsertPartyNpcToCloud(userId, partyId, cloned);
  };

  const handleDuplicate = (npc: CustomNpc) => {
    const copy = createPartyNpc(partyId, {
      ...npc,
      id: undefined,
      name: `${npc.name} (Copy)`,
      partyId,
    });
    setPartyNpcs((prev) => [copy, ...prev]);
    setSelectedId(copy.id);
    emitNpcVitals(copy);
    void syncUpsertPartyNpcToCloud(userId, partyId, copy);
  };

  const handleDelete = async (npc: CustomNpc) => {
    const ok = await askConfirm({
      title: 'Delete Party NPC',
      message: `Remove "${npc.name}" from this party's NPC Storage?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;

    setPartyNpcs((prev) => {
      const next = prev.filter((n) => n.id !== npc.id);
      if (selectedId === npc.id) setSelectedId(next[0]?.id ?? null);
      return next;
    });
    await syncDeletePartyNpcFromCloud(userId, partyId, npc.id);
  };

  const adjustNpcVital = (
    npc: CustomNpc,
    key: 'vigor' | 'tvg' | 'strain' | 'dp' | 'ap',
    delta: number
  ) => {
    const ensured = ensureNpcTrackers(npc);
    const t = ensured.trackers!;
    const vMax = Math.max(1, ensured.stats.vigorMax);
    const sMax = Math.max(1, ensured.stats.strainMax);
    const dMax = Math.max(0, ensured.stats.dpMax);

    let nextVigor = t.vigor;
    let nextTvg = t.tvg;
    let nextStrain = t.strain;
    let nextDp = t.dp;
    let nextAp = t.ap;

    if (key === 'vigor') {
      const absorbed = delta < 0 ? Math.min(nextTvg, -delta) : 0;
      nextTvg = Math.max(0, nextTvg - absorbed);
      nextVigor = Math.max(-vMax, Math.min(vMax, nextVigor + delta + absorbed));
    } else if (key === 'tvg') {
      nextTvg = Math.max(0, nextTvg + delta);
    } else if (key === 'strain') {
      nextStrain = Math.max(0, Math.min(sMax * 2, nextStrain + delta));
    } else if (key === 'dp') {
      nextDp = Math.max(0, Math.min(dMax, nextDp + delta));
    } else if (key === 'ap') {
      nextAp = Math.max(0, nextAp + delta);
    }

    persistNpc({
      ...ensured,
      trackers: {
        vigor: nextVigor,
        tvg: nextTvg,
        strain: nextStrain,
        dp: nextDp,
        ap: nextAp,
      },
    });
  };

  const resetNpcVitals = (npc: CustomNpc) => {
    const ensured = ensureNpcTrackers(npc);
    persistNpc({
      ...ensured,
      trackers: {
        vigor: ensured.stats.vigorMax,
        tvg: 0,
        strain: 0,
        dp: ensured.stats.dpMax,
        ap: ensured.stats.apMax,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {confirmDialog}

      <div className="sheet-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-spectral font-bold text-lg" style={{ color: 'var(--rev-text-bright)' }}>
              Party NPC Storage
            </h3>
            <span
              className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border"
              style={{
                borderColor: 'var(--rev-accent-border)',
                backgroundColor: 'var(--rev-accent-soft)',
                color: 'var(--rev-accent-text)',
              }}
            >
              Leader Only
            </span>
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--rev-text-muted)' }}>
            Store party-specific NPCs and creatures privately. Link them to Owlbear Rodeo tokens or stage them in Combat Tracker with live synced vitals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen((prev) => !prev)}
            className="h-9 rev-btn-secondary px-3 text-xs font-bold"
          >
            Import from My NPCs
          </button>
          <button
            type="button"
            onClick={handleCreateNpc}
            className="h-9 rev-btn-primary px-3.5 text-xs font-bold"
          >
            + New Party NPC
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="sheet-panel-red p-3 text-xs" style={{ color: 'var(--rev-accent-text)' }}>
          {syncNotice}
        </div>
      )}

      {importOpen && (
        <div className="sheet-panel p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-sm" style={{ color: 'var(--rev-text)' }}>
              Import from Personal NPC Library ({personalNpcs.length})
            </h4>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rev-btn-secondary px-2 py-1 text-xs font-bold"
            >
              Close
            </button>
          </div>
          {personalNpcs.length === 0 ? (
            <p className="text-xs italic" style={{ color: 'var(--rev-text-muted)' }}>
              No personal NPCs found in your NPC Creator library yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
              {personalNpcs.map((npc) => (
                <button
                  key={npc.id}
                  type="button"
                  onClick={() => handleImportFromLibrary(npc)}
                  className="rev-card p-2.5 text-left flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-xs truncate" style={{ color: 'var(--rev-text-bright)' }}>
                      {npc.name}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                      {npc.role || 'NPC'} · T{npc.tier} · VG {npc.stats.vigorMax}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold shrink-0" style={{ color: 'var(--rev-accent-text)' }}>
                    + Add
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: NPC List */}
        <div className="sheet-panel p-4 flex flex-col gap-3 lg:col-span-5 min-w-0">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search party NPCs..."
            className="rev-input px-3 py-2 text-xs"
          />

          {filteredNpcs.length === 0 ? (
            <div className="rev-inset p-6 text-center text-xs" style={{ color: 'var(--rev-text-muted)' }}>
              {partyNpcs.length === 0
                ? 'No NPCs in this party storage yet. Create one or import from your NPC library.'
                : 'No NPCs match your search.'}
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[34rem] overflow-y-auto pr-0.5">
              {filteredNpcs.map((rawNpc) => {
                const npc = ensureNpcTrackers(rawNpc);
                const t = npc.trackers!;
                const isSelected = npc.id === selectedId;
                return (
                  <button
                    key={npc.id}
                    type="button"
                    onClick={() => setSelectedId(npc.id)}
                    className={`text-left p-3 rounded-lg border transition-colors flex flex-col gap-2 ${
                      isSelected ? 'ring-1' : ''
                    }`}
                    style={{
                      backgroundColor: isSelected ? 'var(--rev-accent-soft)' : 'var(--rev-surface-inset)',
                      borderColor: isSelected ? 'var(--rev-accent-border)' : 'var(--rev-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm truncate" style={{ color: 'var(--rev-text-bright)' }}>
                          {npc.name}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--rev-text-muted)' }}>
                          {[npc.role || 'NPC', `Tier ${npc.tier}`, `EVA ${npc.stats.eva}`].join(' · ')}
                        </div>
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-wider shrink-0" style={{ color: 'var(--rev-accent-text)' }}>
                        CR {npc.classRank}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 border-t rev-divider-subtle">
                      <CompactVitalMeter
                        kind="vigor"
                        label="VG"
                        current={t.vigor}
                        max={npc.stats.vigorMax}
                        temporaryVigor={t.tvg}
                      />
                      <CompactVitalMeter
                        kind="strain"
                        label="SN"
                        current={t.strain}
                        max={Math.max(1, npc.stats.strainMax)}
                      />
                      <CompactVitalMeter
                        kind="dp"
                        label="DP"
                        current={t.dp}
                        max={Math.max(1, npc.stats.dpMax)}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected NPC Inspector & Live Vitals */}
        <div className="sheet-panel p-4 flex flex-col gap-4 lg:col-span-7 min-w-0">
          {!selectedNpc ? (
            <div className="py-12 text-center text-sm italic" style={{ color: 'var(--rev-text-muted)' }}>
              Select an NPC to edit stats or adjust live vitals.
            </div>
          ) : (
            (() => {
              const npc = ensureNpcTrackers(selectedNpc);
              const t = npc.trackers!;
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b rev-divider pb-3">
                    <div className="min-w-0">
                      <h4 className="font-cinzel font-bold text-lg truncate" style={{ color: 'var(--rev-text-bright)' }}>
                        {npc.name}
                      </h4>
                      <div className="text-xs" style={{ color: 'var(--rev-text-muted)' }}>
                        {npc.role || 'Creature'} · Tier {npc.tier}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => resetNpcVitals(npc)}
                        className="rev-btn-secondary px-2.5 py-1.5 text-xs font-bold"
                      >
                        Reset Vitals
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicate(npc)}
                        className="rev-btn-secondary px-2.5 py-1.5 text-xs font-bold"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(npc)}
                        className="rev-btn-danger px-2.5 py-1.5 text-xs font-bold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Live Vitals Adjuster */}
                  <div className="rev-inset p-3 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--rev-text-muted)' }}>
                        Live Vitals (Syncs with Owlbear Rodeo)
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--rev-text-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={tvgMode}
                          onChange={(e) => setTvgMode(e.target.checked)}
                          className="h-3.5 w-3.5 rounded"
                          style={{ accentColor: '#76a5af' }}
                        />
                        Adjust TVG
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        {
                          kind: 'vigor' as const,
                          adjustKey: (tvgMode ? 'tvg' : 'vigor') as 'vigor' | 'tvg',
                          label: tvgMode ? 'Temporary Vigor' : 'Vigor',
                          current: t.vigor,
                          max: npc.stats.vigorMax,
                          tvg: t.tvg,
                        },
                        {
                          kind: 'strain' as const,
                          adjustKey: 'strain' as const,
                          label: 'Strain',
                          current: t.strain,
                          max: Math.max(1, npc.stats.strainMax),
                          tvg: 0,
                        },
                        {
                          kind: 'dp' as const,
                          adjustKey: 'dp' as const,
                          label: 'Destiny',
                          current: t.dp,
                          max: Math.max(1, npc.stats.dpMax),
                          tvg: 0,
                        },
                        ...(npc.stats.apMax > 0 || t.ap > 0
                          ? [
                              {
                                kind: 'ap' as const,
                                adjustKey: 'ap' as const,
                                label: 'Armour',
                                current: t.ap,
                                max: Math.max(1, npc.stats.apMax),
                                tvg: 0,
                              },
                            ]
                          : []),
                      ].map((row) => (
                        <div key={row.kind} className="rev-surface border rounded-lg p-2.5 flex flex-col gap-2">
                          <CompactVitalMeter
                            kind={row.kind}
                            label={row.label}
                            current={row.current}
                            max={row.max}
                            temporaryVigor={row.tvg}
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => adjustNpcVital(npc, row.adjustKey, -1)}
                              className="rev-btn-secondary px-2.5 py-0.5 text-xs font-bold"
                            >
                              −1
                            </button>
                            <button
                              type="button"
                              onClick={() => adjustNpcVital(npc, row.adjustKey, 1)}
                              className="rev-btn-secondary px-2.5 py-0.5 text-xs font-bold"
                            >
                              +1
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Core Details Form */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="flex flex-col gap-1 font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                      Name
                      <input
                        type="text"
                        value={npc.name}
                        onChange={(e) => persistNpc({ ...npc, name: e.target.value })}
                        className="rev-input px-2.5 py-2 font-normal text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                      Role / Archetype
                      <input
                        type="text"
                        value={npc.role}
                        onChange={(e) => persistNpc({ ...npc, role: e.target.value })}
                        className="rev-input px-2.5 py-2 font-normal text-sm"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    {[
                      { label: 'Tier', value: npc.tier, min: 0, key: 'tier' as const },
                      { label: 'Vigor Max', value: npc.stats.vigorMax, min: 1, key: 'vigorMax' as const },
                      { label: 'Strain Max', value: npc.stats.strainMax, min: 0, key: 'strainMax' as const },
                      { label: 'Destiny Max', value: npc.stats.dpMax, min: 0, key: 'dpMax' as const },
                      { label: 'Armour Max', value: npc.stats.apMax, min: 0, key: 'apMax' as const },
                      { label: 'Evasion', value: npc.stats.eva, min: 0, key: 'eva' as const },
                      { label: 'Accuracy', value: npc.stats.acc, min: -10, key: 'acc' as const },
                      { label: 'Movement', value: npc.stats.mov, min: 0, key: 'mov' as const },
                    ].map((field) => (
                      <label
                        key={field.key}
                        className="flex flex-col gap-1 font-bold"
                        style={{ color: 'var(--rev-text-muted)' }}
                      >
                        {field.label}
                        <input
                          type="number"
                          min={field.min}
                          value={field.value}
                          onChange={(e) => {
                            const val = Math.max(field.min, Number(e.target.value) || 0);
                            if (field.key === 'tier') {
                              persistNpc({ ...npc, tier: val });
                            } else {
                              persistNpc({
                                ...npc,
                                stats: { ...npc.stats, [field.key]: val },
                              });
                            }
                          }}
                          className="rev-input px-2.5 py-1.5 font-normal text-sm tabular-nums"
                        />
                      </label>
                    ))}
                  </div>

                  <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                    Leader Notes
                    <textarea
                      rows={3}
                      value={npc.notes}
                      onChange={(e) => persistNpc({ ...npc, notes: e.target.value })}
                      placeholder="Tactics, lore, secrets, or stat reminders..."
                      className="rev-input p-2.5 font-normal text-xs resize-y"
                    />
                  </label>
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
