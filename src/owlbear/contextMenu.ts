import OBR from '@owlbear-rodeo/sdk';
import { ASSIGN_CONTEXT_MENU_ID, ASSIGN_POPOVER_ID } from './constants';

let contextMenuRegistered = false;

export async function setupObrContextMenu(): Promise<void> {
  if (!OBR.isAvailable || !OBR.isReady || contextMenuRegistered) return;
  contextMenuRegistered = true;

  await OBR.contextMenu.create({
    id: ASSIGN_CONTEXT_MENU_ID,
    icons: [
      {
        icon: '/obr-icon.svg',
        label: 'Reverie: Assign Sheet',
        filter: {
          min: 1,
          max: 1,
          every: [{ key: 'type', value: 'IMAGE' }],
        },
      },
    ],
    onClick: async (context, elementId) => {
      const target = context.items[0];
      if (!target) return;

      await OBR.popover.open({
        id: ASSIGN_POPOVER_ID,
        url: `/obr.html?mode=assign&tokenId=${encodeURIComponent(target.id)}`,
        height: 490,
        width: 348,
        anchorElementId: elementId,
      });
    },
  });
}
