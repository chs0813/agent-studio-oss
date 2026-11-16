import type {
  ExternalAutomationManager,
  ExternalAutomationProvider
} from '../../../../shared/automations-types'
import type { SshConnectionStatus } from '../../../../shared/ssh-types'
import { translate } from '@/i18n/i18n'
import { isConnectingSshStatus } from '@/ssh/ssh-connection-recoverability'

export function isSshConnectionBusy(status: SshConnectionStatus | undefined): boolean {
  return isConnectingSshStatus(status)
}

export function getExternalAutomationActionDisabledMessage(args: {
  manager: ExternalAutomationManager
  providerLabel?: string
  targetKindLabel?: string
  sshStatus?: SshConnectionStatus
  actionInProgress?: boolean
}): string | null {
  if (args.actionInProgress) {
    return translate(
      'auto.components.automations.ExternalAutomationDisplay.actionInProgress',
      'Another automation action is still running.'
    )
  }
  if (args.manager.canManage) {
    return null
  }
  const providerLabel = args.providerLabel ?? getProviderLabel(args.manager.provider)
  const targetKindLabel =
    args.targetKindLabel ?? (args.manager.target.type === 'ssh' ? 'SSH host' : 'Local')
  if (args.manager.target.type === 'ssh') {
    if (isSshConnectionBusy(args.sshStatus)) {
      return translate(
        'auto.components.automations.ExternalAutomationDisplay.waitForConnection',
        'Wait for this {{targetKind}} to finish connecting.',
        { targetKind: targetKindLabel.toLowerCase() }
      )
    }
    if (args.manager.error && !isSshDisconnectedError(args.manager.error)) {
      return args.manager.error
    }
    if (args.sshStatus !== 'connected') {
      return translate(
        'auto.components.automations.ExternalAutomationDisplay.connectBeforeManage',
        'Connect this {{targetKind}} before managing {{provider}} automations.',
        { targetKind: targetKindLabel.toLowerCase(), provider: providerLabel }
      )
    }
    return (
      args.manager.error ??
      translate(
        'auto.components.automations.ExternalAutomationDisplay.cannotManage',
        '{{provider}} cannot manage automations on this {{targetKind}}.',
        { provider: providerLabel, targetKind: targetKindLabel.toLowerCase() }
      )
    )
  }
  return (
    args.manager.error ??
    translate(
      'auto.components.automations.ExternalAutomationDisplay.cannotManage',
      '{{provider}} cannot manage automations on this {{targetKind}}.',
      { provider: providerLabel, targetKind: targetKindLabel.toLowerCase() }
    )
  )
}

function getProviderLabel(provider: ExternalAutomationProvider): string {
  return provider === 'hermes' ? 'Hermes' : 'OpenClaw'
}

function isSshDisconnectedError(message: string): boolean {
  return /ssh target is not connected/i.test(message)
}
