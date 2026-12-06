import { useState, type DragEvent } from 'react';
import {
  ALL_FOLDER_FILTER,
  UNFILED_FOLDER_FILTER,
  buildFolderOptions,
  normalizeFolderName,
  type FolderFilter,
  type FolderSummary,
} from '../../utils/folderOrganizer';

export const FOLDER_ITEM_DRAG_MIME = 'application/x-reverie-folder-item';

export function getFolderDragProps(itemId: string) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(FOLDER_ITEM_DRAG_MIME, itemId);
      e.dataTransfer.setData('text/plain', itemId);
    },
  };
}

export function readDraggedFolderItemId(e: DragEvent<HTMLElement>): string | null {
  const custom = e.dataTransfer.getData(FOLDER_ITEM_DRAG_MIME);
  if (custom) return custom;
  const plain = e.dataTransfer.getData('text/plain');
  return plain || null;
}

export function FolderBar({
  folders,
  totalCount,
  unfiledCount,
  selectedFolder,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDropItemToFolder,
  compact = false,
}: {
  folders: FolderSummary[];
  totalCount: number;
  unfiledCount: number;
  selectedFolder: FolderFilter;
  onSelectFolder: (folder: FolderFilter) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder?: (oldName: string, newName: string) => void;
  onDeleteFolder?: (name: string) => void;
  onDropItemToFolder?: (itemId: string, folder: string | undefined) => void;
  compact?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  const isNamedFolderSelected =
    selectedFolder !== ALL_FOLDER_FILTER && selectedFolder !== UNFILED_FOLDER_FILTER;

  const submitCreate = () => {
    const normalized = normalizeFolderName(newFolderInput);
    if (normalized) {
      onCreateFolder(normalized);
      onSelectFolder(normalized);
    }
    setNewFolderInput('');
    setCreating(false);
  };

  const submitRename = () => {
    if (!isNamedFolderSelected || !onRenameFolder) {
      setRenaming(false);
      return;
    }
    const normalized = normalizeFolderName(renameInput);
    if (normalized && normalized !== selectedFolder) {
      onRenameFolder(selectedFolder, normalized);
      onSelectFolder(normalized);
    }
    setRenaming(false);
  };

  const makeDropHandlers = (dropKey: string, targetFolder: string | undefined) => {
    if (!onDropItemToFolder) return {};
    return {
      onDragOver: (e: DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverTarget !== dropKey) {
          setDragOverTarget(dropKey);
        }
      },
      onDragLeave: () => {
        if (dragOverTarget === dropKey) {
          setDragOverTarget(null);
        }
      },
      onDrop: (e: DragEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setDragOverTarget(null);
        const itemId = readDraggedFolderItemId(e);
        if (itemId) {
          onDropItemToFolder(itemId, targetFolder);
        }
      },
    };
  };

  const buttonPad = compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setRenaming(false);
            onSelectFolder(ALL_FOLDER_FILTER);
          }}
          className={`rounded-md border font-bold transition-colors ${buttonPad}`}
          style={{
            borderColor: selectedFolder === ALL_FOLDER_FILTER ? 'var(--rev-accent-border)' : 'var(--rev-border)',
            backgroundColor: selectedFolder === ALL_FOLDER_FILTER ? 'var(--rev-accent-soft)' : 'var(--rev-surface-inset)',
            color: selectedFolder === ALL_FOLDER_FILTER ? 'var(--rev-accent-text)' : 'var(--rev-text-secondary)',
          }}
        >
          All ({totalCount})
        </button>

        {folders.map((folder) => {
          const active = selectedFolder.toLowerCase() === folder.name.toLowerCase();
          const isDropHot = dragOverTarget === folder.name;
          return (
            <button
              key={folder.name}
              type="button"
              onClick={() => {
                setRenaming(false);
                onSelectFolder(folder.name);
              }}
              title={onDropItemToFolder ? `View or drop entries into "${folder.name}"` : undefined}
              className={`rounded-md border font-bold transition-all ${buttonPad}`}
              style={{
                borderColor: isDropHot
                  ? 'var(--rev-accent-highlight)'
                  : active
                  ? 'var(--rev-accent-border)'
                  : 'var(--rev-border)',
                backgroundColor: isDropHot || active ? 'var(--rev-accent-soft)' : 'var(--rev-surface-inset)',
                color: isDropHot ? 'var(--rev-text-bright)' : active ? 'var(--rev-accent-text)' : 'var(--rev-text-secondary)',
                boxShadow: isDropHot ? '0 0 0 2px var(--rev-accent-border)' : undefined,
              }}
              {...makeDropHandlers(folder.name, folder.name)}
            >
              {folder.name} ({folder.count})
            </button>
          );
        })}

        {(folders.length > 0 || unfiledCount !== totalCount) && (
          <button
            type="button"
            onClick={() => {
              setRenaming(false);
              onSelectFolder(UNFILED_FOLDER_FILTER);
            }}
            title={onDropItemToFolder ? 'View or drop entries here to unfile them' : undefined}
            className={`rounded-md border font-bold transition-all ${buttonPad}`}
            style={{
              borderColor:
                dragOverTarget === UNFILED_FOLDER_FILTER
                  ? 'var(--rev-accent-highlight)'
                  : selectedFolder === UNFILED_FOLDER_FILTER
                  ? 'var(--rev-accent-border)'
                  : 'var(--rev-border)',
              backgroundColor:
                dragOverTarget === UNFILED_FOLDER_FILTER || selectedFolder === UNFILED_FOLDER_FILTER
                  ? 'var(--rev-accent-soft)'
                  : 'var(--rev-surface-inset)',
              color:
                dragOverTarget === UNFILED_FOLDER_FILTER
                  ? 'var(--rev-text-bright)'
                  : selectedFolder === UNFILED_FOLDER_FILTER
                  ? 'var(--rev-accent-text)'
                  : 'var(--rev-text-muted)',
              boxShadow: dragOverTarget === UNFILED_FOLDER_FILTER ? '0 0 0 2px var(--rev-accent-border)' : undefined,
            }}
            {...makeDropHandlers(UNFILED_FOLDER_FILTER, undefined)}
          >
            Unfiled ({unfiledCount})
          </button>
        )}

        {!creating && (
          <button
            type="button"
            onClick={() => {
              setRenaming(false);
              setCreating(true);
              setNewFolderInput('');
            }}
            className={`rev-btn-secondary font-bold ${buttonPad}`}
          >
            + Folder
          </button>
        )}

        {isNamedFolderSelected && !renaming && onRenameFolder && (
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setRenameInput(selectedFolder);
              setRenaming(true);
            }}
            className={`rev-btn-secondary font-bold ${buttonPad}`}
            title={`Rename folder "${selectedFolder}"`}
          >
            Rename
          </button>
        )}

        {isNamedFolderSelected && onDeleteFolder && (
          <button
            type="button"
            onClick={() => {
              setRenaming(false);
              onDeleteFolder(selectedFolder);
            }}
            className={`rev-btn-danger font-bold ${buttonPad}`}
            title={`Remove folder "${selectedFolder}" (moves items to Unfiled)`}
          >
            Delete Folder
          </button>
        )}
      </div>

      {creating && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={newFolderInput}
            onChange={(e) => setNewFolderInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitCreate();
              } else if (e.key === 'Escape') {
                setCreating(false);
                setNewFolderInput('');
              }
            }}
            placeholder="New folder name..."
            autoFocus
            className="rev-input px-2.5 py-1 text-xs flex-1 min-w-[140px]"
          />
          <button
            type="button"
            onClick={submitCreate}
            className="rev-btn-primary px-2.5 py-1 text-xs font-bold"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewFolderInput('');
            }}
            className="rev-btn-secondary px-2 py-1 text-xs font-bold"
          >
            Cancel
          </button>
        </div>
      )}

      {renaming && isNamedFolderSelected && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={renameInput}
            onChange={(e) => setRenameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitRename();
              } else if (e.key === 'Escape') {
                setRenaming(false);
              }
            }}
            placeholder="Rename folder..."
            autoFocus
            className="rev-input px-2.5 py-1 text-xs flex-1 min-w-[140px]"
          />
          <button
            type="button"
            onClick={submitRename}
            className="rev-btn-primary px-2.5 py-1 text-xs font-bold"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setRenaming(false)}
            className="rev-btn-secondary px-2 py-1 text-xs font-bold"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

type FolderSelectProps = {
  value: string | undefined;
  folders: FolderSummary[];
  onChange: (nextFolder: string | undefined) => void;
  onCreateFolder: (name: string) => void;
  label?: string;
  compact?: boolean;
  entryMode?: boolean;
};

function SharedFolderSelect({
  value,
  folders,
  onChange,
  onCreateFolder,
  label = 'Folder',
  compact = false,
  entryMode = false,
}: FolderSelectProps) {
  const [addingInline, setAddingInline] = useState(false);
  const [newName, setNewName] = useState('');
  const current = normalizeFolderName(value) || '';
  const options = buildFolderOptions(folders, current);

  const stopRowEvents = entryMode
    ? {
        onClick: (e: React.MouseEvent) => e.stopPropagation(),
        onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
        onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
        onDragStart: (e: React.DragEvent) => {
          e.stopPropagation();
          e.preventDefault();
        },
      }
    : {};

  if (addingInline) {
    return (
      <div className="flex items-center gap-1" {...stopRowEvents}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (entryMode) e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              const normalized = normalizeFolderName(newName);
              if (normalized) {
                onCreateFolder(normalized);
                onChange(normalized);
              }
              setNewName('');
              setAddingInline(false);
            } else if (e.key === 'Escape') {
              setNewName('');
              setAddingInline(false);
            }
          }}
          placeholder="Folder name..."
          autoFocus
          className={`rev-input px-2 py-1 text-xs ${entryMode ? 'w-28' : 'flex-1 min-w-[100px]'}`}
        />
        <button
          type="button"
          onClick={() => {
            const normalized = normalizeFolderName(newName);
            if (normalized) {
              onCreateFolder(normalized);
              onChange(normalized);
            }
            setNewName('');
            setAddingInline(false);
          }}
          className="rev-btn-primary px-2 py-1 text-[11px] font-bold shrink-0"
        >
          {entryMode ? '✓' : 'Add'}
        </button>
        <button
          type="button"
          onClick={() => {
            setNewName('');
            setAddingInline(false);
          }}
          className="rev-btn-secondary px-1.5 py-1 text-[11px] font-bold shrink-0"
        >
          ×
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5" {...stopRowEvents}>
      {!entryMode && label && (
        <span
          className="text-[10px] font-bold uppercase tracking-wider shrink-0"
          style={{ color: 'var(--rev-text-muted)' }}
        >
          {label}
        </span>
      )}
      <select
        value={current}
        aria-label={entryMode ? 'Move to folder' : label || 'Folder'}
        title={entryMode ? (current ? `Folder: ${current} (move)` : 'Move to folder') : label || 'Folder'}
        onChange={(e) => {
          const val = e.target.value;
          if (val === '__new__') {
            setAddingInline(true);
            setNewName('');
            return;
          }
          onChange(normalizeFolderName(val));
        }}
        className={
          entryMode
            ? 'rev-input px-1.5 py-1 text-[11px] font-medium max-w-[116px] truncate'
            : `rev-input ${compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-xs'} font-normal flex-1 min-w-0`
        }
      >
        <option value="">Unfiled</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        <option value="__new__">+ New Folder...</option>
      </select>
    </div>
  );
}

export function FolderAssignControl(props: Omit<FolderSelectProps, 'entryMode'>) {
  return <SharedFolderSelect {...props} entryMode={false} />;
}

export function FolderMoveControl({
  value,
  folders,
  onChange,
  onCreateFolder,
}: Pick<FolderSelectProps, 'value' | 'folders' | 'onChange' | 'onCreateFolder'>) {
  return (
    <SharedFolderSelect
      value={value}
      folders={folders}
      onChange={onChange}
      onCreateFolder={onCreateFolder}
      entryMode
    />
  );
}
