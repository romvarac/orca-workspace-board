// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Desktop notifications, card history for agent and review changes, and the status bar.
import { diffAlerts, statusBarFor, workspaceToOpen } from '../alerts.mjs'
import { activityChanges, addEntry } from '../activity.mjs'

export function installAnnounce(ctx) {
  const { orca, withState } = ctx

  // Desktop notifications for changes worth interrupting for, and the status bar counts.
  let alertMemory = {}
  let lastWithPr = []
  // One announce at a time: two at once would both see a change as new and say it twice.
  let announceQueue = Promise.resolve()
  function announce(withPr) {
    announceQueue = announceQueue.then(() => announceNow(withPr))
    return announceQueue
  }
  async function announceNow(withPr) {
    lastWithPr = withPr
    try {
      const prefs = {
        needsYou: (await orca.settings.get('notifyNeedsYou')) !== false,
        ci: (await orca.settings.get('notifyCi')) !== false,
        review: (await orca.settings.get('notifyReview')) !== false
      }
      const changes = activityChanges(alertMemory, withPr)
      const { alerts, next } = diffAlerts(alertMemory, withPr, prefs)
      alertMemory = next
      if (changes.length) {
        await withState((s) => { for (const c of changes) addEntry(s, c.id, c.text, Date.now(), c.kind) })
      }
      for (const alert of alerts) await orca.host.call('notifications.show', alert)
      if (orca.host.has('statusBar.update')) {
        await orca.host.call('statusBar.update', { id: 'board-status', ...statusBarFor(withPr) })
      }
    } catch (error) {
      orca.log(`announce failed: ${error?.code ?? ''} ${error?.message ?? error}`)
    }
  }

  orca.commands.register('open-needs-you', async () => {
    const target = workspaceToOpen(lastWithPr)
    if (target) {
      await orca.host.call('workspace.open', { workspaceId: target.id })
      return
    }
    await orca.host.call('notifications.show', { title: 'Nothing needs you', body: 'No agent is waiting and no CI is failing.' })
  })

  return { announce }
}
