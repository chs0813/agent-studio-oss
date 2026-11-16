import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { agentModelCopy as copy } from '@/i18n/managed-agent-model-copy'
import { modelTierCopy } from '@/i18n/model-tier-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentRole,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { studioAgentModelDefault } from '../../../../shared/studio-agent-model-default'
import { displayedAgentModel } from '../../../../shared/studio-thinking-level'
import {
  MODEL_TIERS,
  ModelTierSchema,
  tierModel,
  type ModelTier
} from '../../../../shared/studio-model-tiers'
import type { StudioModelObservation } from '../../../../shared/studio-model-observation'

const selectClass = 'h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm'

export function ManagedAgentRoleModels({
  snapshot,
  agents,
  role,
  disabled,
  onSave,
  reload
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly ManagedAgentInstance[]
  role: ManagedAgentRole
  disabled: boolean
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
  reload?: () => Promise<ManagedAgentDirectorySnapshot | null>
}) {
  const seats = useMemo(
    () =>
      agents.filter((agent) =>
        snapshot.profiles.some(
          (profile) =>
            profile.agentId === agent.id &&
            profile.assignments.some(
              (assignment) => assignment.projectId === null && assignment.roleIds.includes(role.id)
            )
        )
      ),
    [agents, snapshot.profiles, role.id]
  )
  const [tier, setTier] = useState<ModelTier | null>(role.suggestedModelTier ?? null)
  const [observations, setObservations] = useState<Record<string, StudioModelObservation[]>>({})
  const [savedModels, setSavedModels] = useState<Record<string, string | null>>({})
  const [observationRevision, setObservationRevision] = useState(0)
  const [previewRevision, setPreviewRevision] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const locked = disabled || busy
  const overrides = seats.filter(
    (agent) => snapshot.profiles.find((profile) => profile.agentId === agent.id)?.modelTier
  )

  useEffect(() => {
    let active = true
    setObservations({})
    setSavedModels({})
    for (const agent of seats) {
      void window.api?.managedAgents?.modelObservations?.(agent.id).then(
        (entries) =>
          active && setObservations((previous) => ({ ...previous, [agent.id]: entries })),
        () => undefined
      )
      void window.api?.managedAgents?.savedModel?.(agent.id).then(
        (model) => active && setSavedModels((previous) => ({ ...previous, [agent.id]: model })),
        () => undefined
      )
    }
    return () => {
      active = false
    }
  }, [seats, snapshot.revision, observationRevision])

  const saveTier = async () => {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await onSave({
        expectedRevision: snapshot.revision,
        organizationUnits: snapshot.organizationUnits ?? [],
        structurePositions: snapshot.structurePositions ?? [],
        appointments: [],
        roles: snapshot.roles.map((entry) => {
          if (entry.id !== role.id) {
            return entry
          }
          const { suggestedModelTier: _previous, ...rest } = entry
          return tier ? { ...rest, suggestedModelTier: tier } : rest
        })
      })
      setStatus(copy('saved'))
    } catch {
      setError(copy('failed'))
    } finally {
      setBusy(false)
    }
  }

  const savePersonal = async (agentId: string, value: string) => {
    const profile = snapshot.profiles.find((entry) => entry.agentId === agentId)
    const parsed = value ? ModelTierSchema.safeParse(value) : null
    if (!profile || (parsed && !parsed.success)) {
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await window.api.managedAgents.saveProfile({
        agentId,
        expectedRevision: profile.revision,
        assignments: profile.assignments,
        modelTier: parsed?.success ? parsed.data : null
      })
      await reload?.()
      setStatus(copy('saved'))
    } catch {
      setError(copy('failed'))
    } finally {
      setBusy(false)
    }
  }

  const unify = async () => {
    if (previewRevision === null || previewRevision !== snapshot.revision) {
      setError(copy('previewChanged'))
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    let cleared = 0
    try {
      const clear = window.api.managedAgents.clearPostModelOverrides
      if (!clear) {
        throw new Error('studio_model_tiers_unavailable')
      }
      const result = await clear({ roleId: role.id, expectedRevision: previewRevision })
      cleared = result.cleared
      if (result.failed) {
        throw new Error('studio_model_batch_partial')
      }
      setStatus(`${copy('partial')} ${cleared}. ${copy('saved')}`)
      setPreviewRevision(null)
    } catch {
      setError(`${copy('partial')} ${cleared}. ${copy('failed')}`)
    } finally {
      try {
        await reload?.()
      } catch {
        setError(`${copy('partial')} ${cleared}. ${copy('failed')}`)
      } finally {
        setBusy(false)
      }
    }
  }

  return (
    <section className="grid gap-3">
      <label className="grid gap-1 text-xs text-muted-foreground">
        {copy('post')}
        <select
          aria-label={copy('post')}
          className={selectClass}
          disabled={locked}
          value={tier ?? ''}
          onChange={(event) => {
            const parsed = ModelTierSchema.safeParse(event.target.value)
            setTier(parsed.success ? parsed.data : null)
          }}
        >
          <option value="">{copy('unset')}</option>
          {MODEL_TIERS.map((value) => (
            <option key={value} value={value}>
              {modelTierCopy(value)}
            </option>
          ))}
        </select>
      </label>
      <Button
        variant="outline"
        size="sm"
        disabled={locked || tier === (role.suggestedModelTier ?? null)}
        onClick={() => void saveTier()}
      >
        {copy('save')}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={locked || tier !== (role.suggestedModelTier ?? null)}
        onClick={() => setPreviewRevision(snapshot.revision)}
      >
        {copy('preview')}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={locked}
        onClick={() => setObservationRevision((value) => value + 1)}
      >
        {copy('refresh')}
      </Button>
      {previewRevision !== null && (
        <div className="grid gap-2 rounded-md border border-border p-3 text-xs">
          <p>{copy('previewHint')}</p>
          {previewRevision !== snapshot.revision && (
            <p className="text-muted-foreground">{copy('previewChanged')}</p>
          )}
          {overrides.length ? (
            overrides.map((agent) => {
              const withoutOverride = {
                ...snapshot,
                profiles: snapshot.profiles.map((profile) => {
                  if (profile.agentId !== agent.id) {
                    return profile
                  }
                  const { modelTier: _previous, ...rest } = profile
                  return rest
                })
              }
              const next = studioAgentModelDefault(withoutOverride, agent)
              return (
                <p key={agent.id}>
                  {agent.displayName} · {agent.system} ·{' '}
                  {studioAgentModelDefault(snapshot, agent).model ?? copy('unknown')} →{' '}
                  {next.model ?? copy(next.source === 'conflict' ? 'conflict' : 'unset')}
                </p>
              )
            })
          ) : (
            <p>{copy('none')}</p>
          )}
          <Button
            size="sm"
            disabled={
              locked || !overrides.length || !reload || previewRevision !== snapshot.revision
            }
            onClick={() => void unify()}
          >
            {copy('confirm')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={locked}
            onClick={() => setPreviewRevision(null)}
          >
            {copy('cancel')}
          </Button>
        </div>
      )}
      {seats.map((agent) => {
        const tierDefault = studioAgentModelDefault(snapshot, agent)
        const configured = {
          ...tierDefault,
          model: displayedAgentModel({
            system: agent.system,
            savedModel: savedModels[agent.id],
            tierModel: tierDefault.model,
            systemDefaultModel: tierModel(snapshot.modelTiers, agent.system, 'standard')
          })
        }
        const source = configured.source === 'post' ? 'postSource' : configured.source
        const personal = snapshot.profiles.find(
          (profile) => profile.agentId === agent.id
        )?.modelTier
        return (
          <article
            key={agent.id}
            className="grid gap-2 rounded-md border border-border p-3 text-xs"
          >
            <p className="font-medium">
              {agent.displayName} · {agent.system}
            </p>
            <p>
              {copy('configuration')}：
              {configured.model ??
                copy(
                  configured.source === 'conflict'
                    ? 'conflict'
                    : configured.tier
                      ? 'unmapped'
                      : 'unset'
                )}
            </p>
            <p className="text-muted-foreground">
              {copy('source')}：{copy(source)}
            </p>
            <label className="grid gap-1">
              {copy('personal')}
              <select
                aria-label={`${copy('personal')} ${agent.displayName}`}
                className={selectClass}
                value={personal ?? ''}
                disabled={locked || !reload}
                onChange={(event) => void savePersonal(agent.id, event.target.value)}
              >
                <option value="">
                  {copy('postSource')} / {copy('unset')}
                </option>
                {MODEL_TIERS.map((value) => (
                  <option key={value} value={value}>
                    {modelTierCopy(value)}
                  </option>
                ))}
              </select>
            </label>
            {(observations[agent.id]?.length ? observations[agent.id] : [null]).map((entry) => {
              const expected = entry?.source === 'manual' ? entry.model : configured.model
              const mismatch =
                !!entry?.lastExecutionModel &&
                !!expected &&
                entry.lastExecutionModel.id !== expected
              return (
                <div
                  key={entry ? `${entry.scope}:${entry.sessionId}` : 'unknown'}
                  className="grid gap-1 border-t border-border pt-2"
                >
                  {entry && (
                    <p className="truncate text-muted-foreground" title={entry.sessionId}>
                      {copy(entry.scope)} · {entry.sessionId}
                    </p>
                  )}
                  <p>
                    {copy('native')}：{entry?.model ?? copy('unknown')} ·{' '}
                    {copy(
                      entry?.source === 'manual'
                        ? 'manual'
                        : entry?.source === 'default'
                          ? 'following'
                          : 'unknown'
                    )}
                  </p>
                  <p className={mismatch ? 'text-destructive' : 'text-muted-foreground'}>
                    {copy('actual')}：{entry?.lastExecutionModel?.id ?? copy('noEvidence')}
                    {entry?.lastExecutionModel ? ` · ${entry.lastExecutionModel.observedAt}` : ''}
                  </p>
                  {mismatch && <p className="text-destructive">{copy('mismatch')}</p>}
                </div>
              )
            })}
          </article>
        )
      })}
      <p className="text-xs leading-relaxed text-muted-foreground">{copy('hint')}</p>
      {status && (
        <p role="status" className="text-xs text-muted-foreground">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
