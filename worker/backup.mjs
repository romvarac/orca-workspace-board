// Backup files: all boards, tasks, records and card history in one JSON file. Pure.
import { normalizeState } from './board-state.mjs'
import { DEFAULT_PROMPT_TEMPLATE } from './task-details.mjs'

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

/** A local calendar day such as 2026-12-18. */
export function localDay(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A file name such as workspace-board-backup-2026-12-18.json, in local time. */
export function backupFileName(now = Date.now()) {
  return `workspace-board-backup-${localDay(now)}.json`
}

// Automatic backups: the boards as they were when each day began being used, the last 7 days.
export const DAILY_KEY = 'daily-backups'
export const DAILY_KEEP = 7

/**
 * The daily list with today's backup added, or null when today already has one: the first state
 * of a day is kept, so a mistake made later that day can still be undone from it.
 */
export function addDailyBackup(list, state, now = Date.now()) {
  const kept = Array.isArray(list) ? list.filter((e) => typeof e?.day === 'string' && e.state) : []
  const day = localDay(now)
  if (kept.some((e) => e.day === day)) return null
  return [...kept, { day, savedAt: now, state }].sort((a, b) => a.day.localeCompare(b.day)).slice(-DAILY_KEEP)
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
      // Boards that would start agents by themselves, or send agents a prompt other than the
      // default: a backup file may come from someone else, so the panel names these.
      autopilotBoards: state.boards.filter((b) => b.autopilot).map((b) => b.name),
      stationBoards: state.boards.filter((b) => b.stations.length > 0).map((b) => b.name),
      customPromptBoards: state.boards.filter((b) => b.promptTemplate !== DEFAULT_PROMPT_TEMPLATE).map((b) => b.name),
      // A feature's contract goes into every agent prompt on Start all.
      featureContractBoards: state.boards.filter((b) => state.features.some((f) => f.boardId === b.id && f.contract.trim())).map((b) => b.name),
      boards: state.boards.length,
      tasks: state.tasks.length,
      records: state.done.length,
      cardsWithHistory: Object.keys(state.activity).length,
      exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : null
    }
  }
}

/**
 * Turns Autopilot, the factory loop and stations off on every board, so a restored file never
 * starts agents by itself. The stations stay; saving the board's settings turns them on again.
 */
export function withAutopilotOff(state) {
  const off = { askPr: false, fixCi: false, rebase: false }
  return { ...state, boards: state.boards.map((b) => ({ ...b, autopilot: false, loop: off, stationsOn: false })) }
}
