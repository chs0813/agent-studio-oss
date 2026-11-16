import { translate } from '@/i18n/i18n'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useManagedAgentDirectoryRegistry } from '../sessions/use-managed-agent-directory-registry'

/** A saved automation references one directory identity, even when several Agents use the same system. */
export function AutomationAgentField({
  value,
  onChange,
  className
}: {
  value: string
  onChange: (id: string) => void
  className?: string
}): React.JSX.Element {
  const { managedInstances, registryError, registryLoading } = useManagedAgentDirectoryRegistry()
  const selected = managedInstances.find((agent) => agent.id === value)
  return (
    <div className="space-y-2">
      <Select
        value={value}
        onValueChange={onChange}
        disabled={registryLoading || Boolean(registryError)}
      >
        <SelectTrigger
          className={className}
          aria-label={translate('agentStudio.automation.agent', 'Agent')}
        >
          <SelectValue
            placeholder={translate(
              'agentStudio.automation.selectAgent',
              'Select an Agent from the directory'
            )}
          />
        </SelectTrigger>
        <SelectContent>
          {value && !selected ? (
            <SelectItem value={value} disabled>
              {translate('agentStudio.automation.agentUnavailable', 'Agent unavailable')}
            </SelectItem>
          ) : null}
          {managedInstances.map((agent) => (
            <SelectItem key={agent.id} value={agent.id} disabled={Boolean(agent.disabled)}>
              {agent.displayName} · {agent.system}
              {agent.disabled
                ? translate('agentStudio.automation.agentDisabled', ' · Disabled')
                : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {registryError ? <p className="text-destructive text-xs">{registryError}</p> : null}
      {!registryLoading && !registryError && managedInstances.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {translate(
            'agentStudio.automation.createAgentFirst',
            'Create an Agent in the directory first.'
          )}
        </p>
      ) : null}
    </div>
  )
}
