import type { FileEntry } from '../types';

export interface DragSession {
  sourceSide: 'local' | 'remote';
  sourceDir: string;
  entries: FileEntry[];
}

export type DropEffectMode = 'move' | 'copy' | 'transfer';

function normalizePathCmp(p: string): string {
  return p.replace(/[\\/]+$/, '').toLowerCase();
}

function getDrivePrefix(p: string): string {
  const m = /^([a-zA-Z]:)/.exec(p.trim());
  return m ? m[1].toLowerCase() : '';
}

function isSameOrChildPath(candidateTarget: string, sourceFolder: string): boolean {
  const normTarget = normalizePathCmp(candidateTarget);
  const normSource = normalizePathCmp(sourceFolder);
  if (normTarget === normSource) return true;
  return normTarget.startsWith(`${normSource}\\`) || normTarget.startsWith(`${normSource}/`);
}

export function resolveDropAction(params: {
  session: DragSession | null;
  externalPaths: string[];
  targetSide: 'local' | 'remote';
  targetDir: string;
  ctrlKey: boolean;
  shiftKey: boolean;
}): {
  valid: boolean;
  mode: DropEffectMode;
  label: string;
} {
  const { session, externalPaths, targetSide, targetDir, ctrlKey, shiftKey } = params;

  if (!targetDir) {
    return { valid: false, mode: 'copy', label: 'Target folder unavailable' };
  }

  // External OS drop (from Windows Explorer / Desktop into LinkExplorer)
  if (!session) {
    if (externalPaths.length === 0) {
      return { valid: false, mode: 'copy', label: 'No files' };
    }
    if (targetSide === 'remote') {
      return {
        valid: true,
        mode: 'transfer',
        label: `Send ${externalPaths.length} item(s) to Phone`
      };
    }
    // Check if dropping into exact same folder on PC
    const firstParent = externalPaths[0].replace(/[\\/][^\\/]+$/, '');
    if (normalizePathCmp(firstParent) === normalizePathCmp(targetDir) && !ctrlKey) {
      return { valid: false, mode: 'copy', label: 'Already in this folder' };
    }
    const mode: DropEffectMode = shiftKey ? 'move' : 'copy';
    return {
      valid: true,
      mode,
      label: `${mode === 'move' ? 'Move' : 'Copy'} ${externalPaths.length} item(s) here`
    };
  }

  if (session.entries.length === 0) {
    return { valid: false, mode: 'copy', label: 'No items' };
  }

  // Prevent dropping a folder into itself or its own descendant on the same device
  if (session.sourceSide === targetSide) {
    for (const entry of session.entries) {
      if (entry.isDir && isSameOrChildPath(targetDir, entry.path)) {
        return { valid: false, mode: 'move', label: 'Cannot drop a folder into itself' };
      }
    }
    if (normalizePathCmp(session.sourceDir) === normalizePathCmp(targetDir)) {
      return { valid: false, mode: 'move', label: 'Already in this folder' };
    }

    // Windows Explorer rule: same drive defaults to Move (Ctrl -> Copy), cross-drive defaults to Copy (Shift -> Move)
    const srcDrive = getDrivePrefix(session.sourceDir);
    const dstDrive = getDrivePrefix(targetDir);
    const crossDrive = Boolean(srcDrive && dstDrive && srcDrive !== dstDrive);
    let move = !crossDrive;
    if (ctrlKey) move = false;
    else if (shiftKey) move = true;

    return {
      valid: true,
      mode: move ? 'move' : 'copy',
      label: `${move ? 'Move' : 'Copy'} ${session.entries.length} item(s)`
    };
  }

  // Cross-device (PC <-> Phone)
  return {
    valid: true,
    mode: 'transfer',
    label:
      targetSide === 'remote'
        ? `Send ${session.entries.length} item(s) to Phone`
        : `Download ${session.entries.length} item(s) to PC`
  };
}
