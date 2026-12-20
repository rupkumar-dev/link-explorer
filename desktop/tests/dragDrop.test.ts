import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../src/types';
import { resolveDropAction, type DragSession } from '../src/utils/dragDrop';

function makeEntry(path: string, isDir = false): FileEntry {
  return {
    name: path.split(/[\\/]/).pop() || path,
    path,
    isDir,
    size: isDir ? 0 : 100,
    mtimeMs: 1000,
    ext: isDir ? '' : '.txt',
    mimeCategory: isDir ? 'folder' : 'text',
    hidden: false
  };
}

describe('Windows Explorer Drag & Drop Rules', () => {
  it('moves on same drive by default and copies when Ctrl is held', () => {
    const session: DragSession = {
      sourceSide: 'local',
      sourceDir: 'C:\\Users\\user\\Downloads',
      entries: [makeEntry('C:\\Users\\user\\Downloads\\notes.txt')]
    };

    const defaultMove = resolveDropAction({
      session,
      externalPaths: [],
      targetSide: 'local',
      targetDir: 'C:\\Users\\user\\Documents',
      ctrlKey: false,
      shiftKey: false
    });
    expect(defaultMove).toEqual({ valid: true, mode: 'move', label: 'Move 1 item(s)' });

    const ctrlCopy = resolveDropAction({
      session,
      externalPaths: [],
      targetSide: 'local',
      targetDir: 'C:\\Users\\user\\Documents',
      ctrlKey: true,
      shiftKey: false
    });
    expect(ctrlCopy).toEqual({ valid: true, mode: 'copy', label: 'Copy 1 item(s)' });
  });

  it('copies across different drives by default and moves when Shift is held', () => {
    const session: DragSession = {
      sourceSide: 'local',
      sourceDir: 'C:\\Temp',
      entries: [makeEntry('C:\\Temp\\video.mp4')]
    };

    const crossCopy = resolveDropAction({
      session,
      externalPaths: [],
      targetSide: 'local',
      targetDir: 'D:\\Movies',
      ctrlKey: false,
      shiftKey: false
    });
    expect(crossCopy.mode).toBe('copy');
    expect(crossCopy.valid).toBe(true);

    const shiftMove = resolveDropAction({
      session,
      externalPaths: [],
      targetSide: 'local',
      targetDir: 'D:\\Movies',
      ctrlKey: false,
      shiftKey: true
    });
    expect(shiftMove.mode).toBe('move');
    expect(shiftMove.valid).toBe(true);
  });

  it('blocks dropping a folder into itself or its descendant', () => {
    const session: DragSession = {
      sourceSide: 'local',
      sourceDir: 'C:\\Projects',
      entries: [makeEntry('C:\\Projects\\MyApp', true)]
    };

    const intoSelf = resolveDropAction({
      session,
      externalPaths: [],
      targetSide: 'local',
      targetDir: 'C:\\Projects\\MyApp\\src',
      ctrlKey: false,
      shiftKey: false
    });
    expect(intoSelf.valid).toBe(false);
    expect(intoSelf.label).toMatch(/cannot drop/i);
  });

  it('transfers across PC <-> Phone and accepts external OS drops', () => {
    const pcToPhone = resolveDropAction({
      session: {
        sourceSide: 'local',
        sourceDir: 'C:\\Photos',
        entries: [makeEntry('C:\\Photos\\pic.jpg')]
      },
      externalPaths: [],
      targetSide: 'remote',
      targetDir: '/storage/emulated/0/Pictures',
      ctrlKey: false,
      shiftKey: false
    });
    expect(pcToPhone).toEqual({ valid: true, mode: 'transfer', label: 'Send 1 item(s) to Phone' });

    const externalToPhone = resolveDropAction({
      session: null,
      externalPaths: ['C:\\Users\\user\\Desktop\\doc.pdf'],
      targetSide: 'remote',
      targetDir: '/storage/emulated/0/Download',
      ctrlKey: false,
      shiftKey: false
    });
    expect(externalToPhone).toEqual({ valid: true, mode: 'transfer', label: 'Send 1 item(s) to Phone' });
  });
});
