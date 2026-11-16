import React from 'react'
import type { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import type { AutomationRun } from '../../../../shared/automations-types'

export function formatAutomationDateTime(value: number | null | undefined): string {
  if (!value) {
    return translate('auto.components.automations.AutomationRunLabels.never', 'Never')
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(value)
}

export function formatAutomationRelativeTime(
  value: number | null | undefined,
  now = Date.now()
): string | null {
  if (!value) {
    return null
  }
  const diffMs = value - now
  const absMs = Math.abs(diffMs)
  const minuteMs = 60 * 1000
  const hourMs = 60 * minuteMs
  const dayMs = 24 * hourMs
  let amount = 0
  let unit: 'minute' | 'hour' | 'day' | 'now'
  if (absMs < minuteMs) {
    unit = 'now'
  } else if (absMs < hourMs) {
    amount = Math.round(absMs / minuteMs)
    unit = 'minute'
  } else if (absMs < dayMs) {
    amount = Math.round(absMs / hourMs)
    unit = 'hour'
  } else {
    amount = Math.round(absMs / dayMs)
    unit = 'day'
  }
  if (unit === 'now') {
    return translate('auto.components.automations.AutomationRunLabels.now', 'now')
  }
  const text = translate(
    `auto.components.automations.AutomationRunLabels.${unit}`,
    `${amount} ${unit}`,
    { count: amount }
  )
  return diffMs >= 0
    ? translate('auto.components.automations.AutomationRunLabels.in', 'in {{text}}', { text })
    : translate('auto.components.automations.AutomationRunLabels.ago', '{{text}} ago', { text })
}

export function formatAutomationDateTimeWithRelative(
  value: number | null | undefined,
  now = Date.now()
): string {
  const absolute = formatAutomationDateTime(value)
  const relative = formatAutomationRelativeTime(value, now)
  return relative ? `${absolute} (${relative})` : absolute
}

export function getAutomationRunStatusVariant(
  status: AutomationRun['status']
): React.ComponentProps<typeof Badge>['variant'] {
  if (status === 'dispatched' || status === 'completed') {
    return 'secondary'
  }
  if (status.startsWith('skipped')) {
    return 'outline'
  }
  if (status === 'dispatch_failed') {
    return 'destructive'
  }
  return 'dot'
}

export function getAutomationRunStatusLabel(status: AutomationRun['status']): string {
  switch (status) {
    case 'pending':
      return translate('auto.components.automations.AutomationRunLabels.queued', 'Queued')
    case 'dispatching':
      return translate('auto.components.automations.AutomationRunLabels.starting', 'Starting')
    case 'dispatched':
      return translate('auto.components.automations.AutomationRunLabels.launched', 'Launched')
    case 'completed':
      return translate('auto.components.automations.AutomationRunLabels.done', 'Done')
    case 'skipped_precheck':
      return translate(
        'auto.components.automations.AutomationRunLabels.precheckSkipped',
        'Precheck skipped'
      )
    case 'skipped_missed':
      return translate('auto.components.automations.AutomationRunLabels.skipped', 'Skipped')
    case 'skipped_unavailable':
      return translate('auto.components.automations.AutomationRunLabels.unavailable', 'Unavailable')
    case 'skipped_needs_interactive_auth':
      return translate(
        'auto.components.automations.AutomationRunLabels.needsCredentials',
        'Needs credentials'
      )
    case 'dispatch_failed':
      return translate('auto.components.automations.AutomationRunLabels.failed', 'Failed')
  }
}

export const AUTOMATION_EDITOR_SECTION_LABEL_CLASS =
  'text-[11px] font-semibold uppercase tracking-[0.05em]'

export function Field({
  label,
  children,
  className,
  labelClassName
}: {
  label: React.ReactNode
  children: React.ReactNode
  className?: string
  labelClassName?: string
}): React.JSX.Element {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className={cn('text-xs text-muted-foreground', labelClassName)}>{label}</div>
      {children}
    </div>
  )
}
