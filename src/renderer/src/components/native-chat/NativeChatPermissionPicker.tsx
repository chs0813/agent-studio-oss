import { useState } from 'react'
import { Shield, ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../shared/native-chat-session-options'
import { DescriptorMenuRows } from './NativeChatSessionOptionPickers'
import { nativeChatPermissionDescriptor } from './native-chat-permission-labels'
import { nativeChatSessionChoiceLabel } from './native-chat-session-option-labels'

export function isNativeChatPermissionOption(option: SessionOptionDescriptor): boolean {
  // Fast mode is also category=mode; it is not a permission grant.
  return (
    option.id === 'mode' ||
    option.id === 'sandbox' ||
    option.id === 'permissionMode' ||
    option.id === 'permissionBypass' ||
    option.id === 'approvalPolicy' ||
    option.id.startsWith('approval.') ||
    option.id === 'sandboxMode' ||
    option.id === 'elevated_level'
  )
}

/**
 * Permission controls in a snapshot. An ACP session's own mode list (`acpMode`: Antigravity's
 * Default / Accept Edits / Turbo, for example) is its permission choice when the session reports
 * no dedicated permission option, so it moves to the shield picker like every other system's.
 */
export function nativeChatPermissionOptions(
  snapshot: readonly SessionOptionDescriptor[]
): SessionOptionDescriptor[] {
  const dedicated = snapshot.filter(isNativeChatPermissionOption)
  return dedicated.length > 0 ? dedicated : snapshot.filter((option) => option.id === 'acpMode')
}

export function withoutNativeChatPermissionOptions(
  snapshot: readonly SessionOptionDescriptor[]
): SessionOptionDescriptor[] {
  const permissions = new Set(nativeChatPermissionOptions(snapshot))
  return snapshot.filter((option) => !permissions.has(option))
}

export function NativeChatPermissionPicker({
  surface,
  snapshot,
  isWorking
}: {
  surface: SessionOptionsSurface | null
  snapshot: SessionOptionDescriptor[]
  isWorking: boolean
}): React.JSX.Element | null {
  const [pending, setPending] = useState(false)
  const options = nativeChatPermissionOptions(snapshot).map(nativeChatPermissionDescriptor)
  if (!surface || options.length === 0) {
    return null
  }
  const label = options
    .map((option) => {
      if (option.valueSource === 'unknown') {
        return translate('agentStudio.composer.selectPermissions', 'Select permissions')
      }
      if (option.kind.type === 'boolean') {
        return `${option.label}: ${
          option.kind.currentValue
            ? translate('agentStudio.composer.permissionEnabled', 'On')
            : translate('agentStudio.composer.permissionDisabled', 'Off')
        }`
      }
      const current = option.kind.choices.find(
        (choice) => choice.value === option.kind.currentValue
      )
      return current
        ? nativeChatSessionChoiceLabel(current)
        : (option.kind.currentValue ?? option.label)
    })
    .join(' · ')
  const apply = (id: string, value?: SessionOptionValue): void => {
    if (!surface || pending || isWorking) {
      return
    }
    setPending(true)
    void (value === undefined ? surface.invokeAction(id) : surface.setOption(id, value))
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
      .finally(() => setPending(false))
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="max-w-44 text-muted-foreground"
          title={label}
          aria-label={translate('agentStudio.composer.permissions', 'Permissions')}
        >
          <Shield className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="max-h-96 w-72 overflow-y-auto scrollbar-sleek"
      >
        {surface && options.length > 0 ? (
          options.map((option) => (
            <div key={option.id}>
              <DropdownMenuLabel>{option.label}</DropdownMenuLabel>
              {option.description ? (
                <p className="px-2 pb-2 text-xs text-muted-foreground">{option.description}</p>
              ) : null}
              {option.valueSource === 'unknown' ? (
                <p className="px-2 pb-2 text-xs text-muted-foreground">
                  {translate(
                    'agentStudio.composer.permissionUnknown',
                    'Current policy has not been reported. Select a policy here to apply it.'
                  )}
                </p>
              ) : null}
              <DescriptorMenuRows
                descriptor={option}
                pending={pending || isWorking}
                setValue={(value) => apply(option.id, value)}
                invokeAction={() => apply(option.id)}
              />
            </div>
          ))
        ) : (
          <DropdownMenuLabel className="whitespace-normal font-normal text-muted-foreground">
            {translate(
              'agentStudio.composer.permissionsUnavailable',
              'This session connection does not expose permission controls. Native settings remain in effect.'
            )}
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
