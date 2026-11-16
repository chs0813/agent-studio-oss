import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import type { ManagedAgentRole } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

const selectClass = 'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm'

/**
 * Hands a post from one of its holders to another Agent in one step, so a change of person does
 * not leave tickets, the department Room or the primary mark with the previous holder.
 */
export function ManagedAgentRoleHandover({
  role,
  seats,
  agents,
  disabled,
  onDone
}: {
  role: ManagedAgentRole
  /** Agents seated in this post in the group scope. */
  seats: readonly string[]
  agents: readonly ManagedAgentInstance[]
  disabled: boolean
  onDone: () => void
}) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const name = (id: string) => agents.find((agent) => agent.id === id)?.displayName ?? id
  const targets = agents.filter((agent) => !agent.disabled && agent.id !== from)
  if (seats.length === 0) {
    return null
  }
  const handOver = async () => {
    setBusy(true)
    setMessage('')
    setFailure('')
    try {
      const result = await window.api.roomV2.handOverPost({
        roleId: role.id,
        fromAgentId: from,
        toAgentId: to
      })
      setMessage(copy('handoverDone').replace('{{count}}', String(result.movedTicketIds.length)))
      setFrom('')
      setTo('')
      onDone()
    } catch (cause) {
      setFailure(structureFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-2" data-structure-handover>
      <p className="text-sm font-medium">{copy('handover')}</p>
      <p className="text-xs text-muted-foreground">{copy('handoverHelp')}</p>
      <div className="flex gap-2">
        <select
          aria-label={copy('handoverFrom')}
          className={selectClass}
          value={from}
          disabled={disabled || busy}
          onChange={(event) => setFrom(event.target.value)}
        >
          <option value="">{copy('handoverFrom')}</option>
          {seats.map((id) => (
            <option key={id} value={id}>
              {name(id)}
            </option>
          ))}
        </select>
        <select
          aria-label={copy('handoverTo')}
          className={selectClass}
          value={to}
          disabled={disabled || busy || !from}
          onChange={(event) => setTo(event.target.value)}
        >
          <option value="">{copy('handoverTo')}</option>
          {targets.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.displayName} · {agent.system}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || busy || !from || !to}
          onClick={() => void handOver()}
        >
          {copy('handover')}
        </Button>
      </div>
      {message && <p className="text-sm text-muted-foreground">{message}</p>}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </section>
  )
}
