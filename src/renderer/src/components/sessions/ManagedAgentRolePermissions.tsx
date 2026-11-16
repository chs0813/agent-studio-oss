import { useEffect, useState } from 'react'
import { ManagedAgentRolePermissionList } from './ManagedAgentRolePermissionList'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { permissionCopy as copy, permissionLabel } from '@/i18n/managed-agent-permission-copy'
import { structureFailure } from '@/i18n/managed-agent-structure-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import {
  STUDIO_PERMISSION_IDS,
  type StudioPermissionCatalogEntry,
  type StudioPermissionId,
  type StudioRolePermissions
} from '../../../../shared/studio-role-permissions'

/** Edits only original role controls; execution, resource and sensitive controls stay with their owners. */
export function ManagedAgentRolePermissions({
  snapshot,
  roleId,
  disabled,
  onSave
}: {
  snapshot: ManagedAgentDirectorySnapshot
  roleId: string
  disabled: boolean
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
}): React.JSX.Element {
  useTranslation()
  const [reviewed, setReviewed] = useState(snapshot)
  const original = reviewed.roles.find((role) => role.id === roleId)?.permissions ?? {}
  const [draft, setDraft] = useState<StudioRolePermissions>({ ...original })
  const [catalog, setCatalog] = useState<StudioPermissionCatalogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const dirty = Object.values(STUDIO_PERMISSION_IDS).some((id) => draft[id] !== original[id])
  const stale = snapshot.revision !== reviewed.revision

  useEffect(() => {
    let active = true
    const read = window.api?.managedAgents?.permissionCatalog
    if (!read) {
      setLoading(false)
      setError(copy('unavailable'))
      return
    }
    void read().then(
      (entries) => {
        if (active) {
          setCatalog(entries)
          setLoading(false)
        }
      },
      () => {
        if (active) {
          setError(copy('unavailable'))
          setLoading(false)
        }
      }
    )
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!dirty && stale) {
      setReviewed(snapshot)
      setDraft({ ...snapshot.roles.find((role) => role.id === roleId)?.permissions })
    }
  }, [dirty, stale, snapshot, roleId])

  const reload = () => {
    setReviewed(snapshot)
    setDraft({ ...snapshot.roles.find((role) => role.id === roleId)?.permissions })
    setPreview(false)
    setError('')
    setSaved(false)
  }
  const change = (id: StudioPermissionId, value: string) => {
    const next = { ...draft }
    if (value === 'inherit') {
      delete next[id]
    } else if (value === 'allow' || value === 'deny' || value === 'approval') {
      next[id] = value
    } else {
      return
    }
    setDraft(next)
    setSaved(false)
    setError('')
  }
  const changes = catalog.filter(
    (entry) => entry.roleEditable && draft[entry.id] !== original[entry.id]
  )
  const save = async () => {
    if (disabled || saving || stale || !preview || !changes.length) {
      return
    }
    setSaving(true)
    setError('')
    const roles = reviewed.roles.map((role) =>
      role.id === roleId
        ? { ...role, permissions: draft, permissionSchemaVersion: 1 as const }
        : role
    )
    try {
      await onSave({
        expectedRevision: reviewed.revision,
        organizationUnits: reviewed.organizationUnits ?? [],
        roles,
        structurePositions: reviewed.structurePositions ?? [],
        appointments: []
      })
      setReviewed({ ...reviewed, roles })
      setPreview(false)
      setSaved(true)
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  const locked = disabled || loading || saving || stale
  return (
    <section className="grid gap-3" data-role-permissions>
      <p className="text-xs text-muted-foreground">{copy('future')}</p>
      {loading ? <p className="text-sm text-muted-foreground">{copy('loading')}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {stale && dirty ? (
        <div className="grid gap-2 text-sm" role="alert">
          <p>{copy('stale')}</p>
          <Button size="sm" variant="outline" onClick={reload}>
            {copy('refresh')}
          </Button>
        </div>
      ) : null}
      {preview ? (
        <div className="grid gap-2 rounded-md border border-border p-3">
          {changes.map((entry) => (
            <div className="grid gap-1 text-sm" key={entry.id}>
              <span className="font-medium">{permissionLabel(entry)}</span>
              <span>
                {copy(original[entry.id] ?? 'inherit')} → {copy(draft[entry.id] ?? 'inherit')}
              </span>
            </div>
          ))}
          <Button size="sm" disabled={locked} onClick={() => void save()}>
            {copy('save')}
          </Button>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setPreview(false)}>
            {copy('cancel')}
          </Button>
        </div>
      ) : (
        <>
          <ManagedAgentRolePermissionList
            catalog={catalog}
            draft={draft}
            locked={locked}
            onChange={change}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={locked || !changes.length}
            onClick={() => setPreview(true)}
          >
            {copy('preview')}
          </Button>
        </>
      )}
      {saved ? (
        <p role="status" className="text-xs text-muted-foreground">
          {copy('saved')}
        </p>
      ) : null}
    </section>
  )
}
