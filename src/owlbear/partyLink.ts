const PARTY_ID_PATTERN = /^[a-zA-Z0-9_-]{6,128}$/;

export function parsePartyIdFromLink(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (PARTY_ID_PATTERN.test(trimmed) && !trimmed.includes('=')) {
    return trimmed;
  }

  try {
    const candidate =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? new URL(trimmed)
        : trimmed.startsWith('?')
          ? new URL(`https://reverie.local/${trimmed}`)
          : trimmed.includes('party=')
            ? new URL(`https://reverie.local/?${trimmed.replace(/^\?/, '')}`)
            : new URL(`https://${trimmed}`);

    const partyParam = candidate.searchParams.get('party')?.trim() || '';
    if (partyParam && PARTY_ID_PATTERN.test(partyParam)) {
      return partyParam;
    }
  } catch {
    // fall through
  }

  return null;
}

export function buildPartyLinkUrl(origin: string, partyId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/?tab=parties&party=${encodeURIComponent(partyId)}`;
}
