// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Restoring a backup: swapped in inside the write queue, keeping what it replaced for one undo.
import { STORE_KEY, normalizeState } from '../board-state.mjs'
import { BEFORE_RESTORE_KEY, RESTORE_STAGING_KEY, readBackup } from '../backup.mjs'

export function installBackup(ctx) {
  const { orca, withState } = ctx

  // Replaces the whole state object in place: withState saves the object it handed out.
  const replaceState = (state, next) => {
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }

  orca.panels.handle('backup.restore', () =>
    withState(async (state) => {
      const staged = await orca.storage.get(RESTORE_STAGING_KEY)
      const read = readBackup(staged)
      await orca.storage.delete(RESTORE_STAGING_KEY)
      if (!read.ok) throw Object.assign(new Error(read.error), { code: 'invalid_params' })
      await orca.storage.set(BEFORE_RESTORE_KEY, { savedAt: Date.now(), state: JSON.parse(JSON.stringify(state)) })
      replaceState(state, read.state)
      return { ok: true, summary: read.summary }
    })
  )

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
}
