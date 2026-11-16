import { expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../shared/constants'
import type { GlobalSettings } from '../../shared/global-settings-types'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { studioPendingActionSources } from './studio-pending-action-sources'

it('subscribes only to owners, ignores unrelated native output, and releases every subscription', async () => {
  const nativeListeners = new Set<(event: NativeSessionEvent) => void>()
  const settingListeners = new Set<
    (updates: Partial<GlobalSettings>, settings: GlobalSettings) => void
  >()
  const settings = getDefaultSettings('/tmp')
  const nativeRead = vi.fn().mockResolvedValue({ items: [], unavailableBindings: [] })
  const queueRead = vi.fn(() => [])
  const unsubscribeHook = vi.fn(),
    unsubscribeQueue = vi.fn()
  const sources = studioPendingActionSources({
    store: {
      getSettings: () => settings,
      getManagedAgentInstances: () => [],
      onSettingsChanged: (listener) => {
        settingListeners.add(listener)
        return () => {
          settingListeners.delete(listener)
        }
      }
    },
    rooms: null,
    queue: { listQuotaRecoveryCandidates: queueRead, subscribeAll: () => unsubscribeQueue },
    nativeInbox: { read: nativeRead, pendingBindings: () => [] },
    hooks: { getStatusSnapshot: () => [], subscribeStatusRowMutations: () => unsubscribeHook },
    onNativeEvent: (listener) => {
      nativeListeners.add(listener)
      return () => {
        nativeListeners.delete(listener)
      }
    }
  })
  const changes = new Map([...sources.keys()].map((source) => [source, vi.fn()]))
  const cleanup = [...sources].map(([source, reader]) => reader.subscribe(changes.get(source)!))
  for (const listener of nativeListeners) {
    listener({ binding: { agent: 'codex', sessionId: 'session' }, controlsChanged: true })
  }
  expect(changes.get('native')).not.toHaveBeenCalled()
  expect(nativeRead).not.toHaveBeenCalled()
  for (const listener of nativeListeners) {
    listener({
      binding: { agent: 'codex', sessionId: 'session' },
      controlsChanged: true,
      awaitingApproval: true
    })
  }
  expect(changes.get('native')).toHaveBeenCalledOnce()
  expect(changes.get('hooks')).toHaveBeenCalledOnce()
  for (const listener of settingListeners) {
    listener({ studioRuntimeParameters: { quotaProbeSeconds: 45 } }, settings)
  }
  expect(changes.get('rooms')).toHaveBeenCalledOnce()
  expect(changes.get('quota')).toHaveBeenCalledOnce()
  await sources.get('hooks')!.read()
  expect(nativeRead).not.toHaveBeenCalled()
  await sources.get('native')!.read()
  expect(nativeRead).toHaveBeenCalledOnce()
  expect(queueRead).not.toHaveBeenCalled()
  for (const close of cleanup) {
    close()
  }
  expect(nativeListeners.size).toBe(0)
  expect(settingListeners.size).toBe(0)
  expect(unsubscribeHook).toHaveBeenCalledOnce()
  expect(unsubscribeQueue).toHaveBeenCalledOnce()
})
