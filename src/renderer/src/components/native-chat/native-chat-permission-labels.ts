import { translate } from '@/i18n/i18n'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat-session-options'

/** Keep permission words scoped: "off" means something else for reasoning controls. */
export function nativeChatPermissionDescriptor(
  option: SessionOptionDescriptor
): SessionOptionDescriptor {
  const t = (key: string, fallback: string): string => translate(key, fallback)
  const labels: Record<string, string> = {
    permissionMode: t('agentStudio.composer.permissions', 'Permissions'),
    acpMode: t('agentStudio.composer.permissions', 'Permissions'),
    approvalsReviewer: t('agentStudio.composer.permissions', 'Permissions'),
    approvalPolicy: t('agentStudio.composer.approvalPolicy', 'Approval policy'),
    sandboxMode: t('agentStudio.composer.sandboxMode', 'File access'),
    permissionBypass: t('agentStudio.composer.permissionBypass', 'Session approval bypass'),
    'approval.sandbox_approval': t('agentStudio.composer.approvalSandbox', 'Sandbox approval'),
    'approval.rules': t('agentStudio.composer.approvalRules', 'Rule approval'),
    'approval.mcp_elicitations': t('agentStudio.composer.approvalMcp', 'MCP input requests'),
    'approval.request_permissions': t(
      'agentStudio.composer.approvalRequests',
      'Additional permission requests'
    ),
    'approval.skill_approval': t('agentStudio.composer.approvalSkills', 'Skill approval'),
    elevated_level: t('agentStudio.composer.elevatedPermissions', 'Elevated execution')
  }
  const descriptions: Record<string, string> = {
    'Applies to all sessions in this Hermes profile.': t(
      'agentStudio.composer.permissionProfileScope',
      'Applies to all sessions in this Hermes profile.'
    ),
    'Switches the session bypass. The displayed effective state also includes profile and launch overrides.':
      t(
        'agentStudio.composer.permissionBypassScope',
        'Switches the session bypass. The displayed effective state also includes profile and launch overrides.'
      ),
    'Changes apply to the next turn in this session.': t(
      'agentStudio.composer.permissionNextTurn',
      'Changes apply to the next turn in this session.'
    )
  }
  const choices: Record<string, string> = {
    manual: t('agentStudio.composer.permissionValues.manual', 'Ask for approval'),
    default: t('agentStudio.composer.permissionValues.manual', 'Ask for approval'),
    user: t('agentStudio.composer.permissionValues.manual', 'Ask for approval'),
    auto_review: t('agentStudio.composer.permissionValues.smart', 'Automatic approval'),
    auto: t('agentStudio.composer.permissionValues.smart', 'Automatic approval'),
    smart: t('agentStudio.composer.permissionValues.smart', 'Automatic approval'),
    off: t('agentStudio.composer.permissionValues.off', 'Approvals off')
  }
  return {
    ...option,
    label: labels[option.id] ?? option.label,
    description: option.description
      ? (descriptions[option.description] ?? option.description)
      : undefined,
    kind:
      option.kind.type === 'select' &&
      (option.id === 'permissionMode' ||
        option.id === 'approvalsReviewer' ||
        option.id === 'elevated_level')
        ? {
            ...option.kind,
            choices: option.kind.choices.map((choice) => ({
              ...choice,
              label:
                option.id === 'elevated_level'
                  ? ({
                      off: t('agentStudio.composer.elevatedOff', 'Disabled'),
                      on: t('agentStudio.composer.elevatedOn', 'Enabled'),
                      ask: t('agentStudio.composer.elevatedAsk', 'Ask before execution'),
                      full: t('agentStudio.composer.elevatedFull', 'Full elevated access')
                    }[choice.value] ?? choice.label)
                  : (choices[choice.value] ?? choice.label)
            }))
          }
        : option.kind
  }
}
