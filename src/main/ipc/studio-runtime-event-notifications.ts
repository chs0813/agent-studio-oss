import { Notification } from 'electron'
import type { Store } from '../persistence'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import { deliverNativeNotification } from './native-notification-delivery'
import { readNotificationAuthorizationStatus } from './notification-authorization-status'
import { translateMain } from '../i18n/main-i18n'

export async function notifyStudioRuntimeEvents(
  store: Pick<Store, 'getSettings'>,
  events: readonly StudioRuntimeEvent[],
  open: (id: string) => void
): Promise<void> {
  const settings = store.getSettings()
  const first = events[0]
  if (!first || !settings.notifications.enabled || !Notification.isSupported()) {
    return
  }
  if (process.platform === 'darwin' && (await readNotificationAuthorizationStatus()) === 'denied') {
    return
  }
  await deliverNativeNotification(
    {
      source: 'studio-runtime',
      notificationId: first.approvalDigest ? 'studio-approval-digest' : 'studio-runtime-alerts'
    },
    {
      title: first.approvalDigest
        ? translateMain('agentStudio.approvals.digestTitle', 'Autonomy digest')
        : translateMain('agentStudio.dashboard.title', 'Dashboard'),
      body: first.approvalDigest
        ? first.approvalDigest.truncated
          ? translateMain(
              'agentStudio.approvals.digestTruncated',
              '{{day}} digest is ready; the displayed totals are partial.',
              { day: first.approvalDigest.day }
            )
          : translateMain(
              'agentStudio.approvals.digestReady',
              '{{day}} digest is ready; {{count}} approval decisions recorded.',
              {
                day: first.approvalDigest.day,
                count: first.approvalDigest.groups.reduce((sum, group) => sum + group.count, 0)
              }
            )
        : first.kind === 'quota' && first.state === 'recovered'
          ? translateMain(
              'agentStudio.runtimeParameters.quotaRecoveredNotice',
              '{{provider}} quota recovered; {{count}} item(s) resumed.',
              { provider: first.objectId.replace('recovery:', ''), count: first.count ?? 0 }
            )
          : translateMain(
              'agentStudio.events.notification',
              '{{count}} runtime finding(s) need attention',
              { count: events.length }
            )
    },
    settings.notifications,
    () => open(first.id)
  )
}
