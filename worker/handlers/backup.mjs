// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Restoring a backup: swapped in inside the write queue, keeping what it replaced for one undo.
import { STORE_KEY, normalizeState } from '../board-state.mjs'
import { BEFORE_RESTORE_KEY, DAILY_KEY, RESTORE_STAGING_KEY, addDailyBackup, readBackup, withAutopilotOff } from '../backup.mjs'

export function installBackup(ctx) {
  const { orca, withState } = ctx

  // Replaces the whole state object in place: withState saves the object it handed out.
  const replaceState = (state, next) => {
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }

  // Swaps a checked backup in, keeping what it replaces for one undo.
  const swapIn = async (state, read) => {
    if (!read.ok) throw Object.assign(new Error(read.error), { code: 'invalid_params' })
    await orca.storage.set(BEFORE_RESTORE_KEY, { savedAt: Date.now(), state: JSON.parse(JSON.stringify(state)) })
    replaceState(state, read.state)
    return { ok: true, summary: read.summary }
  }

  orca.panels.handle('backup.restore', () =>
    withState(async (state) => {
      const staged = await orca.storage.get(RESTORE_STAGING_KEY)
      await orca.storage.delete(RESTORE_STAGING_KEY)
      // A file may come from someone else: Autopilot stays off until turned on here by hand.
      const read = readBackup(staged)
      return swapIn(state, read.ok ? { ...read, state: withAutopilotOff(read.state) } : read)
    })
  )

  const dailyList = async () => {
    const list = await orca.storage.get(DAILY_KEY)
    return Array.isArray(list) ? list : []
  }

  orca.panels.handle('backup.days', async () =>
    (await dailyList()).map((e) => {
      const state = normalizeState(e.state)
      return { day: e.day, savedAt: e.savedAt, boards: state.boards.length, tasks: state.tasks.length }
    }).reverse()
  )

  orca.panels.handle('backup.restoreDay', ({ day }) =>
    withState(async (state) => {
      const entry = (await dailyList()).find((e) => e.day === day)
      if (!entry) throw Object.assign(new Error('There is no backup from that day'), { code: 'conflict' })
      return swapIn(state, readBackup({ format: 'workspace-board-backup', formatVersion: 1, exportedAt: new Date(entry.savedAt).toISOString(), state: entry.state }))
    })
  )

  // Called when the worker starts and every hour: the first time each day, keeps a copy.
  const dailyBackup = () =>
    withState(async (state) => {
      const next = addDailyBackup(await dailyList(), JSON.parse(JSON.stringify(state)))
      if (next) await orca.storage.set(DAILY_KEY, next)
    }, false).catch((error) => console.warn('Daily backup failed', error))

  orca.panels.handle('backup.revert', () =>
    withState(async (state) => {
      const before = await orca.storage.get(BEFORE_RESTORE_KEY)
      if (!before?.state) throw Object.assign(new Error('There is no restore to undo'), { code: 'conflict' })
      replaceState(state, normalizeState(before.state))
      await orca.storage.delete(BEFORE_RESTORE_KEY)
      return { ok: true }
    })
  )

  orca.panels.handle('backup.info', async () => {
    const before = await orca.storage.get(BEFORE_RESTORE_KEY)
    return { canUndoRestore: !!before?.state, restoredAt: before?.savedAt ?? null, storeKey: STORE_KEY }
  })

  return { dailyBackup }
}
