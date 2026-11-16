import type { CustomRoleTemplateWrite } from '../../../../shared/role-library'
import { useCallback, useEffect, useState } from 'react'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentProfileWrite,
  ManagedAgentRoleWrite,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import { profileCopy, profileFailure } from '@/i18n/managed-agent-profile-copy'
import type { ManagedAgentOrganizationWrite } from '../../../../shared/managed-agent-organization-types'

export function useManagedAgentDirectoryGovernance({ enabled = true }: { enabled?: boolean } = {}) {
  const [snapshot, setSnapshot] = useState<ManagedAgentDirectorySnapshot | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    if (!window.api?.managedAgents?.getDirectory) {
      setError(profileCopy('unavailable'))
      setLoading(false)
      return null
    }
    setLoading(true)
    try {
      const next = await window.api.managedAgents.getDirectory()
      setSnapshot((current) => (current && current.revision > next.revision ? current : next))
      setError('')
      return next
    } catch (cause) {
      setError(profileFailure(cause))
      return null
    } finally {
      setLoading(false)
    }
  }, [])
  // Why the read is gated rather than left to the mount: the member list and the member's detail
  // share one instance of this hook, and that instance now lives above both of them — so it
  // outlives the directory surface. Reading on mount would fetch the directory snapshot on app
  // start for a surface nobody opened.
  useEffect(() => {
    if (!enabled) {
      return
    }
    void reload()
    const refresh = () => {
      void reload()
    }
    window.addEventListener('orca-managed-agent-directory-changed', refresh)
    const unsubscribe = window.api?.managedAgents?.onDirectoryChanged?.(refresh)
    return () => {
      unsubscribe?.()
      window.removeEventListener('orca-managed-agent-directory-changed', refresh)
    }
  }, [enabled, reload])
  const saveProfile = async (value: ManagedAgentProfileWrite) => {
    const next = await window.api.managedAgents.saveProfile(value)
    setSnapshot(next)
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
    return next
  }
  const saveRole = async (value: ManagedAgentRoleWrite) => {
    const next = await window.api.managedAgents.saveRole(value)
    setSnapshot(next)
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
    return next
  }
  const saveOrganization = async (value: ManagedAgentOrganizationWrite) => {
    const write = window.api?.managedAgents?.saveOrganization
    if (!write) {
      throw new Error('managed_agent_organization_unavailable')
    }
    const next = await write(value)
    setSnapshot((current) => (current && current.revision > next.revision ? current : next))
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
    return next
  }
  const saveStructure = async (value: ManagedAgentStructureWrite) => {
    const write = window.api?.managedAgents?.saveStructure
    if (!write) {
      throw new Error('managed_agent_structure_unavailable')
    }
    const next = await write(value)
    setSnapshot((current) => (current && current.revision > next.revision ? current : next))
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
    return next
  }
  const saveRoleTemplate = async (value: CustomRoleTemplateWrite) => {
    const write = window.api?.managedAgents?.saveRoleTemplate
    if (!write) {
      throw new Error('role_library_unavailable')
    }
    const next = await write(value)
    setSnapshot((current) => (current && current.revision > next.revision ? current : next))
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
    return next
  }
  return {
    snapshot,
    error,
    loading,
    reload,
    saveProfile,
    saveRole,
    saveOrganization,
    saveStructure,
    saveRoleTemplate
  }
}
