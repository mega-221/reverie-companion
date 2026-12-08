import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));

let addTransferredItemToData: typeof import('./itemTransfer')['addTransferredItemToData'];
let deductTransferredItemFromData: typeof import('./itemTransfer')['deductTransferredItemFromData'];
let serializeLeaderItemGift: typeof import('./itemTransfer')['serializeLeaderItemGift'];
let parseLeaderItemGift: typeof import('./itemTransfer')['parseLeaderItemGift'];
let getLeaderGiftAckKey: typeof import('./itemTransfer')['getLeaderGiftAckKey'];
let buildConstructInventoryItem: typeof import('./constructs')['buildConstructInventoryItem'];
let DRAGONFLY_CONSTRUCT_SPEC: typeof import('./constructs')['DRAGONFLY_CONSTRUCT_SPEC'];
let defaultCharacterData: typeof import('../defaults')['defaultCharacterData'];

beforeAll(async () => {
  ({ defaultCharacterData } = await import('../defaults'));
  ({
    addTransferredItemToData,
    deductTransferredItemFromData,
    serializeLeaderItemGift,
    parseLeaderItemGift,
    getLeaderGiftAckKey,
  } = await import('./itemTransfer'));
  ({ buildConstructInventoryItem, DRAGONFLY_CONSTRUCT_SPEC } = await import('./constructs'));
});

describe('item transfer data updates', () => {
  it('stacks matching incoming items', () => {
    const data = defaultCharacterData();
    data.items = [{
      id: 'ration-1',
      name: 'Rations',
      qty: 2,
      category: 'Consumable',
    }];

    const result = addTransferredItemToData(data, {
      id: 'incoming',
      name: 'Rations',
      qty: 3,
      category: 'Consumable',
    });

    expect(result.nextData.items).toHaveLength(1);
    expect(result.nextData.items[0].qty).toBe(5);
  });

  it('adds constructs as individual non-stacking entries even when qty > 1', () => {
    const data = defaultCharacterData();
    const existingConstruct = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { id: 'c1' });
    data.items = [existingConstruct];

    const incomingTwo = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { qty: 2 });
    const result = addTransferredItemToData(data, incomingTwo);

    expect(result.nextData.items).toHaveLength(3);
    expect(result.nextData.items.every((item) => item.qty === 1 && item.isConstruct)).toBe(true);
    const ids = new Set(result.nextData.items.map((item) => item.id));
    expect(ids.size).toBe(3);
  });

  it('serializes and parses leader item gift payloads', () => {
    const giftItem = buildConstructInventoryItem(DRAGONFLY_CONSTRUCT_SPEC, { qty: 1 });
    const encoded = serializeLeaderItemGift({
      giftId: 'gift-123',
      partyId: 'party-1',
      partyName: 'Vanguard',
      leaderUserId: 'leader-1',
      leaderName: 'GM',
      targetUserIds: ['player-1', 'player-2'],
      item: giftItem,
      message: 'Reward from the workshop',
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const parsed = parseLeaderItemGift(encoded);
    expect(parsed).not.toBeNull();
    expect(parsed?.giftId).toBe('gift-123');
    expect(parsed?.item.name).toBe('Dragonfly Construct');
    expect(parsed?.item.isConstruct).toBe(true);
    expect(parsed?.targetUserIds).toEqual(['player-1', 'player-2']);
    expect(getLeaderGiftAckKey('gift-123', 'player-1')).toBe('gift-123:player-1');
  });

  it('deducts quantity and preserves the remaining item', () => {
    const data = defaultCharacterData();
    data.items = [{
      id: 'ration-1',
      name: 'Rations',
      qty: 3,
      category: 'Consumable',
    }];

    const result = deductTransferredItemFromData(data, 'items', 'ration-1', 1);

    expect(result).not.toBeNull();
    expect(result?.nextData.items).toHaveLength(1);
    expect(result?.nextData.items[0].qty).toBe(2);
  });

  it('unequips and transfers the requested equipped item', () => {
    const data = defaultCharacterData();
    data.items = [{
      id: 'sword-1',
      name: 'Sword',
      qty: 1,
      category: 'Weapon',
    }];
    data.equipment.mainHand = 'sword-1';

    const result = deductTransferredItemFromData(
      data,
      { slot: 'mainHand' },
      'sword-1',
      1
    );

    expect(result).not.toBeNull();
    expect(result?.nextData.equipment.mainHand).toBe('');
  });
});
