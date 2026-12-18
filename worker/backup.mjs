// Backup files: all boards, tasks, records and card history in one JSON file. Pure.
import { normalizeState } from './board-state.mjs'

export const BACKUP_FORMAT = 'workspace-board-backup'
export const BACKUP_VERSION = 1
// Where a restore keeps what it replaced, so the restore itself can be undone.
export const BEFORE_RESTORE_KEY = 'boards-v1-before-restore'
// Where the panel puts a chosen backup file for the worker to swap in (requests are capped at
// 64 KiB, storage is not).
export const RESTORE_STAGING_KEY = 'restore-staging'

/** The file to save: the stored state as it is, with when it was made. */
export function makeBackup(state, now = Date.now()) {
  return { format: BACKUP_FORMAT, formatVersion: BACKUP_VERSION, exportedAt: new Date(now).toISOString(), state }
}

/** A file name such as workspace-board-backup-2026-12-18.json, in local time. */
export function backupFileName(now = Date.now()) {
  const d = new Date(now)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `workspace-board-backup-${day}.json`
}

/**
 * Checks a parsed backup file. Returns `{ ok: true, state, summary }` with the state cleaned the
 * way storage is, or `{ ok: false, error }` saying what is wrong with the file.
 */
export function readBackup(file) {
  if (!file || typeof file !== 'object') return { ok: false, error: 'This is not a backup file.' }
  if (file.format !== BACKUP_FORMAT) return { ok: false, error: 'This file is not a Workspace Board backup.' }
  if (file.formatVersion !== BACKUP_VERSION) {
    return { ok: false, error: `This backup is format ${file.formatVersion}; this plugin reads format ${BACKUP_VERSION}. Update the plugin first.` }
  }
  if (!file.state || !Array.isArray(file.state.boards) || !file.state.boards.length) {
    return { ok: false, error: 'This backup has no boards in it.' }
  }
  const state = normalizeState(file.state)
  return {
    ok: true,
    state,
    summary: {
      boards: state.boards.length,
      tasks: state.tasks.length,
      records: state.done.length,
      cardsWithHistory: Object.keys(state.activity).length,
      exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : null
    }
  }
}
