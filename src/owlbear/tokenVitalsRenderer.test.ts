import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => {
  const Command = {
    MOVE: 0,
    LINE: 1,
    QUAD: 2,
    CONIC: 3,
    CUBIC: 4,
    CLOSE: 5,
  } as const;

  class BaseBuilder {
    protected item: Record<string, unknown>;
    constructor(type: string, extra: Record<string, unknown> = {}) {
      this.item = {
        id: 'mock-id',
        type,
        name: '',
        position: { x: 0, y: 0 },
        scale: { x: 1, y: 1 },
        rotation: 0,
        visible: true,
        zIndex: 0,
        locked: false,
        disableHit: false,
        layer: 'ATTACHMENT',
        metadata: {},
        ...extra,
      };
    }
    id(v: string) { this.item.id = v; return this; }
    name(v: string) { this.item.name = v; return this; }
    position(v: { x: number; y: number }) { this.item.position = v; return this; }
    scale(v: { x: number; y: number }) { this.item.scale = v; return this; }
    rotation(v: number) { this.item.rotation = v; return this; }
    layer(v: string) { this.item.layer = v; return this; }
    attachedTo(v: string) { this.item.attachedTo = v; return this; }
    disableAttachmentBehavior(v: string[]) { this.item.disableAttachmentBehavior = v; return this; }
    locked(v: boolean) { this.item.locked = v; return this; }
    disableHit(v: boolean) { this.item.disableHit = v; return this; }
    visible(v: boolean) { this.item.visible = v; return this; }
    zIndex(v: number) { this.item.zIndex = v; return this; }
    metadata(v: Record<string, unknown>) { this.item.metadata = v; return this; }
    build() { return this.item; }
  }

  function buildPath() {
    const b = new BaseBuilder('PATH', {
      commands: [],
      style: {
        fillColor: '#000000',
        fillOpacity: 1,
        strokeColor: '#000000',
        strokeOpacity: 1,
        strokeWidth: 0,
        strokeDash: [],
        fillRule: 'nonzero',
      },
    });
    const style = () => (b as unknown as { item: { style: Record<string, unknown> } }).item.style;
    return Object.assign(b, {
      commands(v: unknown[]) { (b as unknown as { item: { commands: unknown[] } }).item.commands = v; return this; },
      fillColor(v: string) { style().fillColor = v; return this; },
      fillOpacity(v: number) { style().fillOpacity = v; return this; },
      strokeColor(v: string) { style().strokeColor = v; return this; },
      strokeOpacity(v: number) { style().strokeOpacity = v; return this; },
      strokeWidth(v: number) { style().strokeWidth = v; return this; },
    });
  }

  function buildText() {
    const b = new BaseBuilder('TEXT', { text: { style: {} } });
    const text = () => (b as unknown as { item: { text: { style: Record<string, unknown>; [k: string]: unknown } } }).item.text;
    return Object.assign(b, {
      width() { return b; },
      height() { return b; },
      textType(v: string) { text().type = v; return b; },
      plainText(v: string) { text().plainText = v; return b; },
      fontFamily(v: string) { text().style.fontFamily = v; return b; },
      fontSize(v: number) { text().style.fontSize = v; return b; },
      fontWeight(v: number) { text().style.fontWeight = v; return b; },
      lineHeight(v: number) { text().style.lineHeight = v; return b; },
      padding(v: number) { text().style.padding = v; return b; },
      textAlign(v: string) { text().style.textAlign = v; return b; },
      textAlignVertical(v: string) { text().style.textAlignVertical = v; return b; },
      fillColor(v: string) { text().style.fillColor = v; return b; },
      fillOpacity(v: number) { text().style.fillOpacity = v; return b; },
      strokeOpacity(v: number) { text().style.strokeOpacity = v; return b; },
      strokeWidth(v: number) { text().style.strokeWidth = v; return b; },
    });
  }

  function buildImage(image: unknown, grid: unknown) {
    return new BaseBuilder('IMAGE', { image, grid });
  }

  return {
    default: { isAvailable: false, isReady: false },
    Command,
    buildImage,
    buildPath,
    buildText,
  };
});

import {
  Command,
  buildImage,
  type Image,
  type Path,
  type PathCommand,
  type Text as ObrTextItem,
} from '@owlbear-rodeo/sdk';
import { getStoredThemeId, getThemeById } from '../theme/themes';
import { TOKEN_LINK_META_KEY, VITAL_BAR_META_KEY } from './constants';
import {
  buildTokenVitalItems,
  pushRoundedRectCommands,
  readTokenLink,
  readVitalBarMeta,
  resolveEffectiveVitalsPosition,
} from './tokenVitalsRenderer';
import type { ObrVitalsSnapshot, TokenCharacterLink } from './types';

describe('tokenVitalsRenderer canvas cards and segments', () => {
  it('draws separate rounded cards without VG/SN labels and uses larger readable value text', () => {
    const token = buildImage(
      { width: 150, height: 150, mime: 'image/png', url: 'https://example.com/token.png' },
      { dpi: 150, offset: { x: 0, y: 0 } }
    )
      .id('tok-1')
      .name('Hero Token')
      .position({ x: 0, y: 0 })
      .build() as Image;

    const link: TokenCharacterLink = {
      characterId: 'char-1',
      characterName: 'Kaelen',
      entityKind: 'character',
      showVitals: true,
      showAp: true,
      position: 'bottom',
      positionMode: 'default',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const snapshot: ObrVitalsSnapshot = {
      characterId: 'char-1',
      entityKind: 'character',
      name: 'Kaelen',
      vigor: 4,
      tvg: 0,
      vigorMax: 6,
      strain: 2,
      strainMax: 6,
      dp: 1,
      dpMax: 2,
      ap: 2,
      apMax: 3,
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const theme = getThemeById(getStoredThemeId()).colors;
    const items = buildTokenVitalItems(
      token,
      link,
      snapshot,
      {
        min: { x: -75, y: -75 },
        max: { x: 75, y: 75 },
        center: { x: 0, y: 0 },
        width: 150,
        height: 150,
      },
      150,
      'sig-test',
      theme,
      'bottom'
    );

    const backdrops = items.filter(
      (item): item is Path =>
        item.type === 'PATH' && readVitalBarMeta(item)?.part === 'backdrop'
    );
    expect(backdrops).toHaveLength(2);
    expect(backdrops.map((b) => b.metadata[VITAL_BAR_META_KEY])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ vitalKey: 'vigor' }),
        expect.objectContaining({ vitalKey: 'strain' }),
      ])
    );

    // Separate thin sheet cards surrounding each bar, using pure MOVE/LINE/CLOSE rounded corners (no Command.QUAD)
    expect(backdrops[0].position.y).not.toBe(backdrops[1].position.y);
    for (const backdrop of backdrops) {
      expect(backdrop.commands.some((cmd) => cmd[0] === Command.QUAD)).toBe(false);
      expect(backdrop.commands.filter((cmd) => cmd[0] === Command.LINE).length).toBeGreaterThan(8);
      expect(backdrop.style.strokeWidth).toBeGreaterThan(0);
      expect(backdrop.style.strokeOpacity).toBeGreaterThan(0);
    }

    // All visible filled & unfilled segments have ZERO outlines and rounded LINE-arc corners
    const segmentPaths = items.filter((item): item is Path => {
      if (item.type !== 'PATH') return false;
      const part = readVitalBarMeta(item)?.part;
      return part === 'fill' || part === 'unfilled';
    });
    const visibleSegmentPaths = segmentPaths.filter((seg) => seg.visible);
    expect(visibleSegmentPaths.length).toBeGreaterThanOrEqual(4);
    for (const seg of visibleSegmentPaths) {
      expect(seg.style.strokeWidth).toBe(0);
      expect(seg.style.strokeOpacity).toBe(0);
      expect(seg.commands.some((cmd) => cmd[0] === Command.QUAD)).toBe(false);
      expect(seg.commands.filter((cmd) => cmd[0] === Command.LINE).length).toBeGreaterThan(8);
    }

    const unfilledPaths = visibleSegmentPaths.filter(
      (seg) => readVitalBarMeta(seg)?.part === 'unfilled'
    );
    expect(unfilledPaths).toHaveLength(2);
    for (const unfilled of unfilledPaths) {
      expect(unfilled.style.fillOpacity).toBe(0.5);
    }

    // No VG/SN label items are rendered on tokens; only large numeric values (2) + AP badge text (1)
    const labelItems = items.filter((item) => readVitalBarMeta(item)?.part === 'label');
    expect(labelItems).toHaveLength(0);

    const valueItems = items.filter(
      (item): item is ObrTextItem =>
        item.type === 'TEXT' && readVitalBarMeta(item)?.part === 'value'
    );
    expect(valueItems).toHaveLength(2);
    for (const valText of valueItems) {
      expect(valText.text.style.fontSize).toBeGreaterThanOrEqual(10);
    }

    const textItems = items.filter((item) => {
      const part = readVitalBarMeta(item)?.part;
      return part === 'value' || part === 'ap_text';
    });
    expect(textItems).toHaveLength(3);
    for (const txt of textItems) {
      expect(txt.type).toBe('TEXT');
    }
  });

  it('renders purple strain overflow on a higher zIndex slot and shows cyan/green combat outlines', () => {
    const token = buildImage(
      { width: 150, height: 150, mime: 'image/png', url: 'https://example.com/token.png' },
      { dpi: 150, offset: { x: 0, y: 0 } }
    )
      .id('tok-2')
      .name('Fighter Token')
      .position({ x: 0, y: 0 })
      .build() as Image;

    const link: TokenCharacterLink = {
      characterId: 'char-2',
      characterName: 'Brynn',
      entityKind: 'character',
      showVitals: true,
      showAp: false,
      position: 'bottom',
      positionMode: 'default',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const snapshot: ObrVitalsSnapshot = {
      characterId: 'char-2',
      entityKind: 'character',
      name: 'Brynn',
      vigor: 5,
      tvg: 2,
      vigorMax: 6,
      strain: 8,
      strainMax: 6,
      dp: 1,
      dpMax: 2,
      ap: 0,
      apMax: 0,
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const bounds = {
      min: { x: -75, y: -75 },
      max: { x: 75, y: 75 },
      center: { x: 0, y: 0 },
      width: 150,
      height: 150,
    };
    const theme = getThemeById(getStoredThemeId()).colors;

    const pendingItems = buildTokenVitalItems(
      token,
      link,
      snapshot,
      bounds,
      150,
      'sig-over',
      theme,
      'bottom',
      'pending'
    );

    const strainPrimary = pendingItems.find(
      (item): item is Path =>
        item.type === 'PATH' &&
        readVitalBarMeta(item)?.vitalKey === 'strain' &&
        readVitalBarMeta(item)?.slot === 'fill_primary'
    );
    const strainOverflow = pendingItems.find(
      (item): item is Path =>
        item.type === 'PATH' &&
        readVitalBarMeta(item)?.vitalKey === 'strain' &&
        readVitalBarMeta(item)?.slot === 'fill_secondary'
    );
    expect(strainPrimary?.visible).toBe(true);
    expect(strainOverflow?.visible).toBe(true);
    expect(strainOverflow?.style.fillColor).toBe('#a855f7');
    expect(strainOverflow!.zIndex).toBeGreaterThan(strainPrimary!.zIndex);

    const vigorValue = pendingItems.find(
      (item): item is ObrTextItem =>
        item.type === 'TEXT' && readVitalBarMeta(item)?.vitalKey === 'vigor'
    );
    expect(vigorValue?.text.plainText).toBe('7/6');

    const cyanOutline = pendingItems.find(
      (item): item is Path =>
        item.type === 'PATH' && readVitalBarMeta(item)?.slot === 'combat_outline'
    );
    expect(cyanOutline?.visible).toBe(true);
    expect(cyanOutline?.style.strokeColor).toBe('#22d3ee');

    const activeItems = buildTokenVitalItems(
      token,
      { ...link, showVitals: false },
      snapshot,
      bounds,
      150,
      'sig-active-only',
      theme,
      'bottom',
      'active'
    );
    expect(activeItems).toHaveLength(1);
    const greenOutline = activeItems[0] as Path;
    expect(greenOutline.visible).toBe(true);
    expect(greenOutline.style.strokeColor).toBe('#22c55e');
  });

  it('resolves universal vitals position unless token explicitly overrides', () => {
    expect(
      resolveEffectiveVitalsPosition({ position: 'bottom', positionMode: 'default' }, 'top')
    ).toBe('top');
    expect(
      resolveEffectiveVitalsPosition({ position: 'bottom', positionMode: 'override' }, 'top')
    ).toBe('bottom');
    expect(
      resolveEffectiveVitalsPosition({ position: 'top', positionMode: 'override' }, 'bottom')
    ).toBe('top');
  });

  it('clamps corner radius cleanly and emits only MOVE/LINE/CLOSE commands', () => {
    const cmds: PathCommand[] = [];
    pushRoundedRectCommands(cmds, 0, 0, 10, 5, 1);
    expect(cmds.some((c) => c[0] === Command.QUAD)).toBe(false);
    expect(cmds.filter((c) => c[0] === Command.LINE)).toHaveLength(24);
    expect(cmds[cmds.length - 1]).toEqual([Command.CLOSE]);

    const fallbackCmds: PathCommand[] = [];
    pushRoundedRectCommands(fallbackCmds, 0, 0, 10, 5, 0);
    expect(fallbackCmds.some((c) => c[0] === Command.QUAD)).toBe(false);
    expect(fallbackCmds).toHaveLength(5);
  });

  it('reads construct token links and renders only VG + AP on construct tokens', () => {
    const rawToken = buildImage(
      { width: 150, height: 150, mime: 'image/png', url: 'https://example.com/df.png' },
      { dpi: 150, offset: { x: 0, y: 0 } }
    )
      .id('tok-construct')
      .name('Dragonfly Construct')
      .metadata({
        [TOKEN_LINK_META_KEY]: {
          characterId: 'construct:char-1:item-1',
          characterName: 'Dragonfly Construct',
          entityKind: 'construct',
          ownerCharacterId: 'char-1',
          constructItemId: 'item-1',
          showVitals: true,
          showAp: true,
          position: 'bottom',
          positionMode: 'default',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      })
      .build() as Image;

    const parsed = readTokenLink(rawToken);
    expect(parsed?.entityKind).toBe('construct');
    expect(parsed?.ownerCharacterId).toBe('char-1');
    expect(parsed?.constructItemId).toBe('item-1');

    const snapshot: ObrVitalsSnapshot = {
      characterId: 'construct:char-1:item-1',
      entityKind: 'construct',
      name: 'Dragonfly Construct',
      vigor: 8,
      tvg: 0,
      vigorMax: 8,
      strain: 0,
      strainMax: 0,
      dp: 0,
      dpMax: 0,
      ap: 0,
      apMax: 1,
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const items = buildTokenVitalItems(
      rawToken,
      parsed!,
      snapshot,
      {
        min: { x: -75, y: -75 },
        max: { x: 75, y: 75 },
        center: { x: 0, y: 0 },
        width: 150,
        height: 150,
      },
      150,
      'sig-construct',
      getThemeById(getStoredThemeId()).colors,
      'bottom'
    );

    const backdrops = items.filter(
      (item): item is Path => item.type === 'PATH' && readVitalBarMeta(item)?.part === 'backdrop'
    );
    expect(backdrops).toHaveLength(1);
    expect(readVitalBarMeta(backdrops[0])?.vitalKey).toBe('vigor');

    const apText = items.find(
      (item): item is ObrTextItem =>
        item.type === 'TEXT' && readVitalBarMeta(item)?.part === 'ap_text'
    );
    expect(apText?.text.plainText).toBe('AP 0');
  });
});
