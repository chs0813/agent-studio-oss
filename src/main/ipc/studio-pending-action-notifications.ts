import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { app, Notification } from 'electron'
import type { Store } from '../persistence'
import type { StudioPendingActions } from '../studio-ops/studio-pending-actions'
import type { StudioPendingActionNotice } from '../../shared/studio-pending-actions'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { StudioPendingNotifications } from '../studio-ops/studio-pending-notifications'
import { translateMain } from '../i18n/main-i18n'
import { getTrustedUIRendererWindow } from './ui'
import { deliverNativeNotification } from './native-notification-delivery'
import { readNotificationAuthorizationStatus } from './notification-authorization-status'

export function createPendingActionNotifications(
  store: Pick<Store, 'getSettings'>,
  service: Pick<StudioPendingActions, 'snapshot'>,
  send: (notice: StudioPendingActionNotice) => void,
  events?: StudioRuntimeEventStore
): StudioPendingNotifications {
  return new StudioPendingNotifications({
    reserve: events
      ? (id, cooldown) => events.reserveNotification(`pending:${id}`, cooldown)
      : undefined,
    history: events ? (id) => events.notificationHistory(`pending:${id}`) : undefined,
    settings: () => store.getSettings().studioRuntimeParameters,
    badge: (count) => {
      app.setBadgeCount(count)
    },
    notify: async (items) => {
      const settings = store.getSettings()
      const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
      const ids = items
        .filter(
          (item) =>
            !events ||
            (item.source !== 'quota' && events.latest('approval', item.id)?.state === 'open')
        )
        .map((item) => item.id)
      if (!ids.length) {
        return
      }
      const durationMs = parameters.pendingToastSeconds * 1000
      const window = getTrustedUIRendererWindow()
      if (window?.isFocused()) {
        send({ kind: 'new', ids, durationMs })
        return
      }
      if (
        !parameters.pendingSystemNotifications ||
        !settings.notifications.enabled ||
        !Notification.isSupported()
      ) {
        return
      }
      if (
        process.platform === 'darwin' &&
        (await readNotificationAuthorizationStatus()) === 'denied'
      ) {
        return
      }
      const currentIds = new Set(service.snapshot().items.map((item) => item.id))
      const remainingIds = ids.filter((id) => currentIds.has(id))
      if (!remainingIds.length) {
        return
      }
      if (getTrustedUIRendererWindow()?.isFocused()) {
        send({ kind: 'new', ids: remainingIds, durationMs })
        return
      }
      try {
        const result = deliverNativeNotification(
          { source: 'studio-pending', notificationId: 'studio-pending-actions' },
          {
            title: translateMain('agentStudio.pendingActions.title', 'Needs you'),
            body: translateMain(
              'agentStudio.pendingActions.notification',
              '{{count}} item(s) need your attention',
              { count: remainingIds.length }
            )
          },
          settings.notifications,
          () => {
            const current = new Set(service.snapshot().items.map((item) => item.id))
            send({ kind: 'open', ids: remainingIds.filter((id) => current.has(id)), durationMs })
          }
        )
        void Promise.resolve(result).catch((error: unknown) =>
          console.error('[Studio pending notification]', error)
        )
      } catch (error) {
        console.error('[Studio pending notification]', error)
      }
    }
  })
}
