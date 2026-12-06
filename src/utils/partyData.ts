import { supabase } from '../supabase';
import type { Character, CharacterData, Party, PartyMember } from '../types';
import { safeCharacterData } from './characterSync';

export type SharedPartyCharacterRow = {
  id: string;
  party_id: string;
  character_id: string;
  user_id: string;
  character_name?: string;
  character_data?: CharacterData;
  created_at?: string;
};

export type EnrichedPartyCharacter = {
  id: string;
  party_id: string;
  character_id: string;
  user_id: string;
  character: Character;
  username?: string;
};

export async function fetchEnrichedPartyCharacters(
  sharedRows: SharedPartyCharacterRow[],
  profileMap?: Map<string, string>
): Promise<EnrichedPartyCharacter[]> {
  const charIds = Array.from(
    new Set(sharedRows.map((row) => row.character_id).filter(Boolean))
  );

  const liveCharMap = new Map<string, Character>();
  if (charIds.length > 0) {
    const { data: liveChars } = await supabase
      .from('characters')
      .select('*')
      .in('id', charIds);

    for (const lc of (liveChars as Character[]) || []) {
      liveCharMap.set(lc.id, lc);
    }
  }

  return sharedRows.map((row) => {
    const live = liveCharMap.get(row.character_id);
    const fallbackAllowedEditors = Array.isArray(row.character_data?.allowedEditors)
      ? row.character_data.allowedEditors
      : [];

    const character: Character = live || {
      id: row.character_id,
      user_id: row.user_id,
      name: row.character_name || 'Unnamed Character',
      data: safeCharacterData(row.character_data),
      allowed_editors: fallbackAllowedEditors,
      created_at: row.created_at || new Date().toISOString(),
      updated_at: row.created_at || new Date().toISOString(),
    };

    return {
      id: row.id,
      party_id: row.party_id,
      character_id: row.character_id,
      user_id: row.user_id,
      username: profileMap?.get(row.user_id) || row.user_id.slice(0, 8),
      character,
    };
  });
}

export async function fetchAccessibleUserParties(userId: string, userEmail: string): Promise<{
  parties: Party[];
  memberships: PartyMember[];
  activeParties: Party[];
  pendingInvites: PartyMember[];
}> {
  const normalizedEmail = userEmail.toLowerCase();
  const [membersRes, partiesRes] = await Promise.all([
    supabase.from('party_members').select('*'),
    supabase.from('parties').select('*').order('created_at', { ascending: false }),
  ]);

  if (membersRes.error) throw membersRes.error;
  if (partiesRes.error) throw partiesRes.error;

  const memberships = (membersRes.data as PartyMember[]) || [];
  const parties = (partiesRes.data as Party[]) || [];

  const pendingInvites = memberships.filter(
    (m) => (m.user_id === userId || m.email.toLowerCase() === normalizedEmail) && m.status === 'pending'
  );

  const activePartyIds = new Set([
    ...parties.filter((p) => p.owner_id === userId).map((p) => p.id),
    ...memberships
      .filter(
        (m) =>
          (m.user_id === userId || m.email.toLowerCase() === normalizedEmail) &&
          m.status === 'accepted'
      )
      .map((m) => m.party_id),
  ]);

  const activeParties = parties.filter((p) => activePartyIds.has(p.id));

  return { parties, memberships, activeParties, pendingInvites };
}
