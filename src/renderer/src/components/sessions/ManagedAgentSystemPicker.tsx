import { AgentIcon } from '@/lib/agent-catalog'
import { cn } from '@/lib/utils'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'
import { AGENT_SESSION_SYSTEM_LABELS, AGENT_SESSION_SYSTEMS } from './agent-session-systems'
import type { RuntimeSystem } from './types'

/** All systems side by side, so the choice is one click and the options stay visible. */
export function ManagedAgentSystemPicker({
  value,
  onChange,
  disabled
}: {
  value: RuntimeSystem
  onChange: (system: RuntimeSystem) => void
  disabled?: boolean
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={copy('system')}
      className="flex flex-wrap gap-2"
      data-create-agent-system
    >
      {AGENT_SESSION_SYSTEMS.map((system) => {
        const selected = system === value
        return (
          <button
            key={system}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled || !isManagedAgentSystem(system)}
            data-create-agent-system-option={system}
            onClick={() => onChange(system)}
            className={cn(
              'flex h-9 items-center gap-2 rounded-md border px-3 text-sm transition-colors disabled:opacity-50',
              selected
                ? 'border-foreground bg-accent font-medium'
                : 'border-border hover:bg-accent/60'
            )}
          >
            <AgentIcon agent={system} size={14} />
            {AGENT_SESSION_SYSTEM_LABELS[system]}
          </button>
        )
      })}
    </div>
  )
}
