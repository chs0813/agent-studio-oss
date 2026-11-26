import { useEffect, useState } from 'react'
import { projectDepartmentCopy as copy } from '@/i18n/studio-project-department-copy'
import {
  STUDIO_AGENT_EFFORTS,
  STUDIO_AGENT_PERMISSIONS,
  studioAgentSettingsSystem,
  type StudioAgentSessionSettings,
  type StudioAgentSettings
} from '../../../../shared/studio-agent-settings'
import type { SystemModelChoices } from '../../../../shared/studio-model-tiers'

export type AgentSettingsDraft = { model?: string; effort?: string; permission?: string }

type Choice = { value: string; label: string }

const selectClass = 'h-8 min-w-0 rounded-md border border-input bg-background px-1.5 text-xs'

/** The Agent's model choices, loaded once per mount; empty while unavailable. */
export function useModelChoices(): SystemModelChoices {
  const [choices, setChoices] = useState<SystemModelChoices>({})
  useEffect(() => {
    let active = true
    void window.api?.managedAgents?.modelTierChoices?.().then(
      (value) => active && setChoices(value),
      () => undefined
    )
    return () => {
      active = false
    }
  }, [])
  return choices
}

/** What one Agent currently has and may pick, whichever system keeps it. */
type Loaded = {
  model: string | null
  effort: string | null
  permission: string | null
  efforts: readonly Choice[]
  permissions: readonly Choice[] | null
  models: readonly Choice[]
}

const plain = (values: readonly string[]): Choice[] =>
  values.map((value) => ({ value, label: value }))

function useAgentSettings(agentId: string, system: string): Loaded | 'none' | null {
  const kind = studioAgentSettingsSystem(system)
  const [loaded, setLoaded] = useState<Loaded | 'none' | null>(null)
  useEffect(() => {
    let active = true
    const done = (value: Loaded | 'none') => active && setLoaded(value)
    if (kind) {
      void window.api?.managedAgents?.agentSettings?.(agentId, kind).then(
        (value: StudioAgentSettings) =>
          done({
            ...value,
            efforts: plain(STUDIO_AGENT_EFFORTS[kind]),
            permissions: plain(STUDIO_AGENT_PERMISSIONS[kind]),
            models: []
          }),
        () => undefined
      )
    } else {
      void window.api?.managedAgents?.agentSessionSettings?.(agentId).then(
        (value: StudioAgentSessionSettings | null) =>
          done(value ? { ...value, permission: null, permissions: null } : 'none'),
        () => done('none')
      )
    }
    return () => {
      active = false
    }
  }, [agentId, kind])
  return loaded
}

/**
 * Model, thinking level and execution permission of one Agent. Claude and Codex keep them as the
 * Agent's own settings; other systems keep model and thinking level in the Agent's native session
 * picker. Either way every place that shows them reads the same owner.
 */
export function AgentSettingsFields({
  agentId,
  system,
  choices,
  draft,
  disabled,
  onChange
}: {
  agentId: string
  system: string
  choices: SystemModelChoices
  draft: AgentSettingsDraft
  disabled: boolean
  onChange: (draft: AgentSettingsDraft) => void
}): React.JSX.Element {
  const loaded = useAgentSettings(agentId, system)
  if (loaded === 'none') {
    return <span className="text-xs text-muted-foreground">{copy('unsupported')}</span>
  }
  const saved = loaded ?? undefined
  const model = draft.model ?? saved?.model ?? ''
  // A new model drops the old thinking level, as it does in the composer.
  const effort = draft.effort ?? (draft.model ? '' : (saved?.effort ?? ''))
  const permission = draft.permission ?? saved?.permission ?? ''
  const models = saved?.models.length ? saved.models : (choices[system] ?? [])
  const field = (
    label: string,
    value: string,
    values: readonly Choice[],
    set: (value: string) => void
  ) => (
    <select
      aria-label={label}
      title={label}
      className={selectClass}
      value={value}
      disabled={disabled}
      onChange={(event) => set(event.target.value)}
    >
      <option value="">{copy('keep')}</option>
      {value && !values.some((entry) => entry.value === value) ? (
        <option value={value}>{value}</option>
      ) : null}
      {values.map((entry) => (
        <option key={entry.value} value={entry.value}>
          {entry.label}
        </option>
      ))}
    </select>
  )
  return (
    <div className="grid grid-cols-3 gap-1.5" data-agent-settings={agentId}>
      {field(copy('model'), model, models, (value) => {
        const { effort: _effort, ...rest } = draft
        onChange(value ? { ...rest, model: value } : rest)
      })}
      {saved?.efforts.length || !saved ? (
        field(copy('effort'), effort, saved?.efforts ?? [], (value) =>
          onChange({ ...draft, effort: value || undefined })
        )
      ) : (
        <span />
      )}
      {saved?.permissions
        ? field(copy('permission'), permission, saved.permissions, (value) =>
            onChange({ ...draft, permission: value || undefined })
          )
        : null}
    </div>
  )
}

/** Saves each changed Agent's settings; one failure does not stop the others. */
export async function saveAgentSettingsDrafts(
  drafts: Record<string, AgentSettingsDraft>,
  systems: Record<string, string>
): Promise<number> {
  const api = window.api?.managedAgents
  let failed = 0
  for (const [agentId, draft] of Object.entries(drafts)) {
    const kind = studioAgentSettingsSystem(systems[agentId] ?? '')
    if (!draft.model && !draft.effort && !draft.permission) {
      continue
    }
    if (kind) {
      await api?.saveAgentSettings?.({ agentId, system: kind, ...draft }).catch(() => {
        failed += 1
      })
      continue
    }
    const { model, effort } = draft
    await api
      ?.saveAgentSessionSettings?.({
        agentId,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {})
      })
      .then(
        (count) => {
          failed += count
        },
        () => {
          failed += 1
        }
      )
  }
  return failed
}
