import { join } from 'node:path'
import { homedir } from 'node:os'
import { resolveOrcaManagedCodexHomePath } from '../codex/codex-home-paths'
import { getCodexAccountHomeSessionDirectories } from '../codex/codex-account-home-discovery'
import { SessionUsageService } from '../usage/session-usage-service'
import { studioSessionUsageLabels } from '../studio-ops/studio-session-usage-source'
import { DEFAULT_USAGE_COST_WEIGHTS } from '../../shared/session-usage-measurements'
import { readStudioWorkflowNodeHistory } from '../studio-ops/studio-workflow-node-history'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { studioUsageAttributions } from '../studio-ops/studio-usage-source'
import { z } from 'zod'
import { StudioRuntimeEvents } from '../studio-ops/studio-runtime-events'
import { openInspectionRepairTicket } from '../studio-ops/studio-inspection-ticket'
import { notifyStudioRuntimeEvents } from './studio-runtime-event-notifications'
import { app, ipcMain, type WebContents } from 'electron'
import { StudioDashboardService } from '../studio-ops/studio-dashboard-service'
import { studioDashboardSource } from '../studio-ops/studio-dashboard-source'
import { agentHookServer } from '../agent-hooks/server'
import { isTrustedBrowserRenderer, requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { readStudioUsageControls } from '../studio-ops/studio-usage-controls-source'

export function registerStudioDashboardHandlers(
  deps: Omit<Parameters<typeof studioDashboardSource>[0], 'hooks'>
): void {
  const clients = new Map<WebContents, string>()
  const notifyUsage = () => {
    for (const [client, url] of clients) {
      if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
        client.send('studioDashboard:usageChanged')
      }
    }
  }
  const measurements = new SessionUsageService({
    codexRoots: [
      join(homedir(), '.codex', 'sessions'),
      join(resolveOrcaManagedCodexHomePath(), 'sessions'),
      ...getCodexAccountHomeSessionDirectories()
    ],
    changed: notifyUsage
  })
  const labels = () => {
    const room = (deps.readRooms ?? (() => deps.rooms))()
    const cutoff = new Date()
    cutoff.setHours(0, 0, 0, 0)
    cutoff.setDate(cutoff.getDate() - 6)
    return studioSessionUsageLabels(
      room?.getStatus().ready ? room.repository : null,
      deps.store.getManagedAgentInstances(),
      cutoff.toISOString()
    )
  }
  const measurementTimer = setInterval(
    () => measurements.read(labels(), '7d', DEFAULT_USAGE_COST_WEIGHTS),
    60000
  )
  measurementTimer.unref()
  const measurementStart = setTimeout(
    () => measurements.read(labels(), '7d', DEFAULT_USAGE_COST_WEIGHTS),
    1000
  )
  measurementStart.unref()
  ipcMain.handle(
    'studioDashboard:getMeasurements',
    (event, range: unknown, weights: unknown, refresh: unknown) => {
      requireTrustedBrowserRenderer(event)
      const sender = event.sender
      if (!clients.has(sender)) {
        sender.once('destroyed', () => clients.delete(sender))
      }
      clients.set(sender, sender.getURL())
      const factor = z.number().finite().nonnegative()
      return measurements.read(
        labels(),
        z.enum(['today', '7d']).parse(range),
        z.object({ read: factor, write: factor, output: factor }).parse(weights),
        z.boolean().optional().parse(refresh) ?? false
      )
    }
  )
  ipcMain.handle('studioDashboard:getUsageControls', (event) => {
    requireTrustedBrowserRenderer(event)
    return readStudioUsageControls()
  })
  const source = studioDashboardSource({ ...deps, hooks: agentHookServer })
  const readRooms = deps.readRooms ?? (() => deps.rooms)
  let events: StudioRuntimeEventStore | null = null
  let runtime: StudioRuntimeEvents | null = null
  let closeEvents: () => void = () => {}
  let changed: () => void = () => {}
  const currentRuntime = () => {
    const room = readRooms()
    const next = room?.getStatus().ready ? room.repository.runtimeEvents : null
    if (next !== events) {
      runtime?.close()
      closeEvents()
      events = next
      runtime = events
        ? new StudioRuntimeEvents({
            events,
            source,
            settings: () => deps.store.getSettings().studioRuntimeParameters,
            subscribeQueue: (listener) => deps.queue.subscribeAll(listener),
            subscribeTick: (listener) =>
              room?.automationTicks?.subscribeTick(listener) ?? (() => {}),
            dataDir: app.getPath('userData'),
            repair: (report, alerts) => {
              if (room?.tickets) {
                openInspectionRepairTicket(room.tickets, report, alerts)
              }
            },
            notify: (items) => {
              void notifyStudioRuntimeEvents(deps.store, items, (id) => {
                for (const [client, url] of clients) {
                  if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
                    client.send('studioDashboard:openEvent', id)
                  }
                }
              }).catch(() => console.error('[studio] runtime notification unavailable'))
            }
          })
        : null
      closeEvents = events?.subscribe(changed) ?? (() => {})
    }
    return runtime
  }
  const service = new StudioDashboardService({
    ...source,
    read: () => {
      const body = source.read()
      const runtime = currentRuntime()
      return runtime
        ? { ...body, ...runtime.snapshot() }
        : { ...body, unavailable: [...body.unavailable, 'runtime_events'] }
    },
    subscribe: (listener) => {
      changed = listener
      return [...source.subscribe(listener), () => closeEvents()]
    }
  })
  const unsubscribe = service.subscribe((update) => {
    for (const [client, url] of clients) {
      if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
        client.send('studioDashboard:changed', update)
      } else {
        clients.delete(client)
      }
    }
  })
  currentRuntime()
  ipcMain.handle('studioDashboard:getSnapshot', async (event) => {
    requireTrustedBrowserRenderer(event)
    const sender = event.sender
    if (!clients.has(sender)) {
      sender.once('destroyed', () => clients.delete(sender))
    }
    const url = sender.getURL()
    clients.set(sender, url)
    const snapshot = await service.read()
    requireTrustedBrowserRenderer(event)
    if (sender.getURL() !== url) {
      clients.delete(sender)
      throw new Error('ipc_untrusted_renderer')
    }
    return snapshot
  })
  const usageCleanup = deps.usage?.subscribe(() => {
    for (const [client, url] of clients) {
      if (isTrustedBrowserRenderer(client) && client.getURL() === url) {
        client.send('studioDashboard:usageChanged')
      }
    }
  })
  ipcMain.handle('studioDashboard:getUsage', async (event, range: unknown, refresh: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!deps.usage) {
      throw new Error('studio_usage_unavailable')
    }
    const selected = z.enum(['7d', '30d', '90d', 'all']).parse(range)
    const force = z.boolean().optional().parse(refresh) ?? false
    const sender = event.sender
    if (!clients.has(sender)) {
      sender.once('destroyed', () => clients.delete(sender))
    }
    const url = sender.getURL()
    clients.set(sender, url)
    await deps.usage.refresh(force)
    requireTrustedBrowserRenderer(event)
    if (sender.getURL() !== url) {
      throw new Error('ipc_untrusted_renderer')
    }
    const roomForUsage = readRooms()
    const attributions = studioUsageAttributions(
      roomForUsage?.getStatus().ready ? roomForUsage.repository : null,
      deps.store.getManagedAgentInstances(),
      selected
    )
    return deps.usage.getStudioUsage(attributions.items, selected, attributions.truncated)
  })
  ipcMain.handle('studioDashboard:getWorkflowNodeHistory', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const url = event.sender.getURL()
    const history = await readStudioWorkflowNodeHistory(input)
    requireTrustedBrowserRenderer(event)
    if (event.sender.getURL() !== url) {
      throw new Error('ipc_untrusted_renderer')
    }
    return history
  })
  ipcMain.handle('studioDashboard:getEvent', (event, id: unknown) => {
    requireTrustedBrowserRenderer(event)
    currentRuntime()
    return events?.get(z.uuid().parse(id)) ?? null
  })
  ipcMain.handle('studioDashboard:runInspection', async (event) => {
    requireTrustedBrowserRenderer(event)
    const url = event.sender.getURL()
    const runtime = currentRuntime()
    if (!runtime) {
      throw new Error('studio_runtime_events_unavailable')
    }
    const report = await runtime.inspection.run(true)
    requireTrustedBrowserRenderer(event)
    if (event.sender.getURL() !== url) {
      throw new Error('ipc_untrusted_renderer')
    }
    return report
  })
  ipcMain.handle('studioDashboard:exportDiagnostics', (event, day: unknown) => {
    requireTrustedBrowserRenderer(event)
    currentRuntime()
    if (!events) {
      throw new Error('studio_runtime_events_unavailable')
    }
    return events.diagnosticDay(z.iso.date().parse(day))
  })
  app.once('will-quit', () => {
    clearInterval(measurementTimer)
    clearTimeout(measurementStart)
    measurements.close()
    runtime?.close()
    usageCleanup?.()
    ipcMain.removeHandler('studioDashboard:getMeasurements')
    ipcMain.removeHandler('studioDashboard:getUsage')
    ipcMain.removeHandler('studioDashboard:getUsageControls')
    ipcMain.removeHandler('studioDashboard:getEvent')
    ipcMain.removeHandler('studioDashboard:getWorkflowNodeHistory')
    ipcMain.removeHandler('studioDashboard:runInspection')
    ipcMain.removeHandler('studioDashboard:exportDiagnostics')
    unsubscribe()
    service.close()
    clients.clear()
    ipcMain.removeHandler('studioDashboard:getSnapshot')
  })
}
