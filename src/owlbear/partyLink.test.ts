import { describe, expect, it } from 'vitest';
import { buildPartyLinkUrl, parsePartyIdFromLink } from './partyLink';

describe('partyLink', () => {
  it('extracts party IDs from full Reverie party URLs and query strings', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(parsePartyIdFromLink(`https://reverie.app/?tab=parties&party=${id}`)).toBe(id);
    expect(parsePartyIdFromLink(`http://localhost:3000/?party=${id}&character=char-1`)).toBe(id);
    expect(parsePartyIdFromLink(`?tab=parties&party=${id}`)).toBe(id);
    expect(parsePartyIdFromLink(`party=${id}`)).toBe(id);
    expect(parsePartyIdFromLink(id)).toBe(id);
  });

  it('rejects empty or invalid party links', () => {
    expect(parsePartyIdFromLink('')).toBeNull();
    expect(parsePartyIdFromLink('   ')).toBeNull();
    expect(parsePartyIdFromLink('https://reverie.app/?tab=characters')).toBeNull();
    expect(parsePartyIdFromLink('not valid url with spaces')).toBeNull();
  });

  it('builds shareable party links cleanly', () => {
    expect(buildPartyLinkUrl('https://reverie.app/', 'party-123')).toBe(
      'https://reverie.app/?tab=parties&party=party-123'
    );
  });
});
