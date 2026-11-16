import { app } from 'electron'
import { EASEL_UPSTREAM_CHECK_KEY } from '../../shared/media/easel-upstream'
import {
  resolveStudioRuntimeParameters,
  type StudioRuntimeParameters
} from '../../shared/studio-runtime-parameters'
import { EaselUpstreamInspection } from '../media/easel-upstream-inspection'
import { checkEaselUpstream } from '../media/easel-upstream-report'
import type { PluginKvStore } from '../plugins/plugin-storage-store'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'

let configuration: {
  bundleRoot: string
  python: () => string | undefined
  settings: Pick<PluginKvStore, 'get' | 'set'>
  parameters: () => StudioRuntimeParameters | undefined
} | null = null
const attached = new WeakSet<RoomV2Runtime>()

export function configureStudioEaselInspection(value: NonNullable<typeof configuration>): void {
  configuration = value
}

/** Attach both desktop and serve to the same original Room routine clock. */
export function attachStudioEaselInspection(room: RoomV2Runtime): void {
  const config = configuration
  if (!config || attached.has(room) || !room.automationTicks || !room.tickets) {
    return
  }
  const abort = new AbortController()
  const inspection = new EaselUpstreamInspection({
    events: room.repository.runtimeEvents,
    tickets: room.tickets,
    hours: () => resolveStudioRuntimeParameters(config.parameters()).easelUpstreamCheckHours,
    read: () => config.settings.get(EASEL_UPSTREAM_CHECK_KEY),
    save: (status) => {
      const result = config.settings.set(EASEL_UPSTREAM_CHECK_KEY, status)
      if (!result.ok) {
        throw new Error(result.error)
      }
    },
    dataDir: app.getPath('userData'),
    check: () =>
      checkEaselUpstream({
        bundleRoot: config.bundleRoot,
        python: config.python() ?? (process.platform === 'win32' ? 'python' : 'python3'),
        signal: abort.signal
      })
  })
  const unsubscribe = room.automationTicks.subscribeTick(() => {
    void inspection.tick()
  })
  attached.add(room)
  app.once('before-quit', () => {
    unsubscribe()
    inspection.stop()
    abort.abort()
  })
}
