import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { modelTierCopy as copy } from '@/i18n/model-tier-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { RUNTIME_SYSTEM_LABELS } from '../../../../shared/session-runtime-types'
import {
  MODEL_TIERS,
  type ModelTierTable,
  type SystemModelChoices
} from '../../../../shared/studio-model-tiers'

const selectClass =
  'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60'

/**
 * The tier table: for each system, which of its models counts as strong, standard and light. The
 * choices are the models the system's own picker offers, so a cell can only name a real model.
 */
export function ModelTierPanel({
  snapshot,
  embedded = false
}: {
  snapshot: ManagedAgentDirectorySnapshot
  /** Inside a settings pane, which owns the heading, padding and scrolling. */
  embedded?: boolean
}): React.JSX.Element {
  const [table, setTable] = useState<ModelTierTable>(snapshot.modelTiers ?? {})
  const [choices, setChoices] = useState<SystemModelChoices | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const systems = snapshot.roleTemplateSystems ?? []

  useEffect(() => {
    let active = true
    const read = window.api.managedAgents?.modelTierChoices
    if (!read) {
      setChoices({})
      return () => {
        active = false
      }
    }
    read().then(
      (next) => active && setChoices(next),
      () => active && setChoices({})
    )
    return () => {
      active = false
    }
  }, [])

  const save = async () => {
    const write = window.api.managedAgents?.saveModelTiers
    if (!write) {
      return
    }
    setStatus('saving')
    try {
      await write({ expectedRevision: snapshot.revision, table })
      setStatus('saved')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <section
      className={
        embedded
          ? 'grid content-start gap-4'
          : 'scrollbar-sleek grid min-h-0 content-start gap-4 overflow-y-auto p-5'
      }
    >
      {embedded ? null : (
        <div className="grid gap-1">
          <h2 className="text-base font-semibold">{copy('heading')}</h2>
          <p className="text-sm text-muted-foreground">{copy('intro')}</p>
        </div>
      )}
      <div className="grid gap-2" data-model-tier-table>
        <div className="hidden grid-cols-[8rem_repeat(3,minmax(0,1fr))] gap-2 text-xs font-medium text-muted-foreground md:grid">
          <span>{copy('system')}</span>
          {MODEL_TIERS.map((tier) => (
            <span key={tier}>{copy(tier)}</span>
          ))}
        </div>
        {systems.map((system) => {
          const offered = choices?.[system] ?? []
          return (
            <div
              key={system}
              className="grid gap-2 rounded-md border border-border p-3 md:grid-cols-[8rem_repeat(3,minmax(0,1fr))] md:items-center md:border-0 md:p-0"
              data-model-tier-system={system}
            >
              <span className="text-sm font-medium">{RUNTIME_SYSTEM_LABELS[system] ?? system}</span>
              {MODEL_TIERS.map((tier) => {
                const value = table[system]?.[tier] ?? ''
                const known = offered.some((choice) => choice.value === value)
                return (
                  <select
                    key={tier}
                    aria-label={`${RUNTIME_SYSTEM_LABELS[system] ?? system} · ${copy(tier)}`}
                    className={selectClass}
                    value={value}
                    disabled={choices === null || status === 'saving'}
                    onChange={(event) => {
                      const next = event.target.value
                      const { [tier]: _dropped, ...rest } = table[system] ?? {}
                      setTable({ ...table, [system]: next ? { ...rest, [tier]: next } : rest })
                      setStatus('idle')
                    }}
                  >
                    <option value="">{copy('unset')}</option>
                    {value && !known ? (
                      <option value={value}>
                        {offered.length > 0 ? `${value} · ${copy('notOffered')}` : value}
                      </option>
                    ) : null}
                    {offered.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                )
              })}
              {choices !== null && offered.length === 0 ? (
                <p className="text-xs text-muted-foreground md:col-span-4">{copy('noChoices')}</p>
              ) : null}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={status === 'saving'} onClick={() => void save()}>
          {status === 'saving' ? copy('saving') : copy('save')}
        </Button>
        {status === 'saved' || status === 'failed' ? (
          <p
            role={status === 'failed' ? 'alert' : 'status'}
            className={
              status === 'failed' ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'
            }
          >
            {copy(status)}
          </p>
        ) : null}
      </div>
    </section>
  )
}
