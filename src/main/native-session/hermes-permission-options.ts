import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'

export function hermesPermissionOptions(
  policy: string | undefined,
  effectiveBypass: boolean | undefined
): SessionOptionDescriptor[] {
  return [
    {
      id: 'permissionMode',
      label: 'Approval policy',
      category: 'mode',
      description: 'Applies to all sessions in this Hermes profile.',
      kind: {
        type: 'select',
        currentValue: policy,
        choices: ['manual', 'smart', 'off'].map((value) => ({ value, label: value }))
      },
      valueSource: policy ? 'reported' : 'unknown',
      transport: 'agent-session',
      settable: true
    },
    {
      id: 'permissionBypass',
      label: 'Session approval bypass',
      category: 'mode',
      description:
        'Switches the session bypass. The displayed effective state also includes profile and launch overrides.',
      kind: { type: 'boolean', currentValue: effectiveBypass },
      valueSource: effectiveBypass === undefined ? 'unknown' : 'reported',
      transport: 'agent-session',
      settable: true
    }
  ]
}
