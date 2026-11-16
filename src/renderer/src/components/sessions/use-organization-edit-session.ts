import { useState } from 'react'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import {
  emptyOrganizationView,
  type ManagedAgentOrganizationView,
  type ManagedAgentOrganizationWrite
} from '../../../../shared/managed-agent-organization-types'
import { organizationEditFailure } from '@/i18n/managed-agent-organization-edit-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { organizationProjectMembers } from '../../../../shared/managed-agent-organization-validation'

type Session = {
  mode: 'layout' | 'relations'
  revision: number
  original: ManagedAgentOrganizationView
  present: ManagedAgentOrganizationView
  past: ManagedAgentOrganizationView[]
  future: ManagedAgentOrganizationView[]
}
export function useOrganizationEditSession(
  projectId: string | null | undefined,
  snapshot: ManagedAgentDirectorySnapshot | null,
  onSave: (value: ManagedAgentOrganizationWrite) => Promise<ManagedAgentDirectorySnapshot>,
  instances?: readonly ManagedAgentInstance[]
) {
  const [session, setSession] = useState<Session | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const start = (mode: Session['mode'], latest = snapshot) => {
    if (projectId === undefined || !latest) {
      return
    }
    const view = structuredClone(
      latest.organizationViews?.find((entry) => entry.projectId === projectId) ??
        emptyOrganizationView(projectId)
    )
    if (instances) {
      const members = new Set(
        organizationProjectMembers(instances, latest, projectId).map((instance) => instance.id)
      )
      view.positions = view.positions.filter(
        (position) => position.agentId === null || members.has(position.agentId)
      )
    }
    setSession({
      mode,
      revision: latest.revision,
      original: view,
      present: view,
      past: [],
      future: []
    })
    setError('')
    setSaved(false)
  }
  const edit = (update: (view: ManagedAgentOrganizationView) => ManagedAgentOrganizationView) => {
    if (saving) {
      return
    }
    setSession((current) => {
      if (!current) {
        return current
      }
      const next = update(current.present)
      return JSON.stringify(next) === JSON.stringify(current.present)
        ? current
        : {
            ...current,
            present: next,
            past: [...current.past.slice(-29), current.present],
            future: []
          }
    })
    setError('')
  }
  const undo = () =>
    setSession((current) => {
      const previous = current?.past.at(-1)
      if (!current || !previous || saving) {
        return current
      }
      return {
        ...current,
        present: previous,
        past: current.past.slice(0, -1),
        future: [current.present, ...current.future]
      }
    })
  const redo = () =>
    setSession((current) =>
      !current?.future.length || saving
        ? current
        : {
            ...current,
            present: current.future[0],
            past: [...current.past, current.present],
            future: current.future.slice(1)
          }
    )
  const cancel = () => {
    if (!saving) {
      setSession(null)
      setError('')
      setSaved(false)
    }
  }
  const save = async () => {
    if (!session || saving) {
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({ ...session.present, expectedRevision: session.revision })
      setSession(null)
      setSaved(true)
    } catch (cause) {
      setError(organizationEditFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  return {
    session,
    start,
    edit,
    undo,
    redo,
    cancel,
    save,
    error,
    saved,
    saving,
    dirty: !!session && JSON.stringify(session.present) !== JSON.stringify(session.original)
  }
}
