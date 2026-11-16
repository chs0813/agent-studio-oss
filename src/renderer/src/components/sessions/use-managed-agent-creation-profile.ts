import { useState } from 'react'
import type {
  ManagedAgentAssignment,
  ManagedAgentCreationProfile,
  ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { managedAgentRoleTemplateRuntimeSupports } from '../../../../shared/managed-agent-role-template-catalog'
import { currentRoleTemplates, type RoleLibraryEntry } from '../../../../shared/role-library'
import { defaultModelTier, type ModelTier } from '../../../../shared/studio-model-tiers'
import { departmentPostSeats } from '../../../../shared/studio-department-seat'
import type { DepartmentChoice } from './ManagedAgentDepartmentField'
import { placeInDepartment } from './managed-agent-department-placement'
import { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'

/**
 * What a new Agent is (its role) and where it sits (a post, a project), gathered into the profile
 * the directory stores with the Agent in one write.
 */
export function useManagedAgentCreationProfile(
  system: string,
  presetPostId?: string | null,
  enabled = true
) {
  const governance = useManagedAgentDirectoryGovernance({ enabled })
  const snapshot = governance.snapshot
  const [role, setChosenRole] = useState<RoleLibraryEntry | null>(null)
  const [roleTouched, setRoleTouched] = useState(false)
  const [customization, setCustomization] = useState('')
  const [postId, setPostId] = useState<string | null>(presetPostId ?? null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [department, setDepartment] = useState<DepartmentChoice>({ kind: 'none' })
  const [chosenTier, setModelTier] = useState<ModelTier | null>(null)
  const roleSupported = managedAgentRoleTemplateRuntimeSupports(snapshot, system)
  const roles = currentRoleTemplates(snapshot?.roleTemplates)
  // A post or project removed while the dialog was open must not be written.
  const post = snapshot?.roles.some((entry) => entry.id === postId) ? postId : null
  const project = snapshot?.projects.some((entry) => entry.id === projectId) ? projectId : null
  const assignments: ManagedAgentAssignment[] = [
    ...(post ? [{ projectId: null, roleIds: [post], responsibilities: '' }] : []),
    ...(project ? [{ projectId: project, roleIds: [], responsibilities: '' }] : [])
  ]
  // Until the user picks, a post created from a department preset brings its suggested role.
  const suggestedId = snapshot?.roles.find((entry) => entry.id === post)?.suggestedRoleTemplateId
  const suggested = suggestedId ? (roles.find((entry) => entry.id === suggestedId) ?? null) : null
  const chosen = roleSupported ? (roleTouched ? role : (suggested ?? role)) : null
  // A seat in a post starts on the post's tier: its manager strong, everyone else standard.
  const postEntry = snapshot?.roles.find((entry) => entry.id === post)
  const departmentLeadPost =
    department.kind === 'existing'
      ? snapshot?.organizationUnits?.find((unit) => unit.id === department.unitId)?.leadRoleId
      : undefined
  const automaticTier: ModelTier | null = postEntry
    ? (postEntry.suggestedModelTier ??
      defaultModelTier(
        (snapshot?.organizationUnits ?? []).some((unit) => unit.leadRoleId === postEntry.id)
      ))
    : department.kind === 'new'
      ? defaultModelTier(true)
      : department.kind === 'existing' && snapshot
        ? defaultModelTier(
            !departmentLeadPost || departmentPostSeats(snapshot, departmentLeadPost) === 0
          )
        : null
  const modelTier = chosenTier ?? automaticTier ?? undefined
  const setRole = (next: RoleLibraryEntry | null) => {
    setRoleTouched(true)
    setChosenRole(next)
  }
  const profile: ManagedAgentCreationProfile | null = snapshot
    ? {
        assignments,
        expectedRevision: snapshot.revision,
        ...(modelTier ? { modelTier } : {}),
        ...(snapshot.roleTemplateApplicationMode || snapshot.roleTemplateSystems
          ? {
              roleTemplate: chosen
                ? {
                    templateId: chosen.id,
                    version: chosen.version,
                    contentHash: chosen.contentHash
                  }
                : null,
              templateCustomization: chosen ? customization : ''
            }
          : {})
      }
    : null
  /**
   * The profile to write with the Agent. A department choice is turned into a seat first (creating
   * the department or a staff post when needed), so the profile names the directory it now matches.
   */
  const resolveProfile = async (
    departmentWorkspace = false,
    worktreeRepoId?: string | null
  ): Promise<ManagedAgentCreationProfile | null> => {
    const withWorktree = (
      value: ManagedAgentCreationProfile | null,
      directory: ManagedAgentDirectorySnapshot | null
    ): ManagedAgentCreationProfile | null => {
      if (
        !value ||
        !worktreeRepoId ||
        !directory?.studioWorkspaceSystems?.some((entry) => entry === system)
      ) {
        return value
      }
      const assigned = new Set(value.assignments.flatMap((row) => row.roleIds))
      const units =
        directory.organizationUnits?.filter((unit) =>
          directory.roles.some(
            (role) => role.organizationUnitId === unit.id && assigned.has(role.id)
          )
        ) ?? []
      if (units.length > 1) {
        throw new Error('studio_agent_department_mismatch')
      }
      const departmentId = units[0]?.id
      return departmentId
        ? {
            ...value,
            workspacePreparation: {
              kind: 'permanent-worktree',
              departmentId,
              repoId: worktreeRepoId
            }
          }
        : value
    }
    const selectedProfile =
      departmentWorkspace && profile
        ? { ...profile, workspacePreparation: { kind: 'department-default' as const } }
        : profile
    if (!profile || post || department.kind === 'none') {
      return withWorktree(selectedProfile, snapshot)
    }
    const placed = await placeInDepartment(department, chosen?.name ?? '')
    if (!placed) {
      return withWorktree(selectedProfile, snapshot)
    }
    await governance.reload()
    setPostId(placed.postId)
    const unitId = placed.snapshot.roles.find(
      (entry) => entry.id === placed.postId
    )?.organizationUnitId
    if (unitId) {
      setDepartment({ kind: 'existing', unitId })
    }
    return withWorktree(
      {
        ...selectedProfile,
        expectedRevision: placed.snapshot.revision,
        assignments: [
          { projectId: null, roleIds: [placed.postId], responsibilities: '' },
          ...assignments
        ],
        modelTier: chosenTier ?? defaultModelTier(placed.lead)
      },
      placed.snapshot
    )
  }
  return {
    supportsDepartmentWorkspace:
      snapshot?.studioWorkspaceSystems?.some((value) => value === system) === true,
    governance,
    department,
    setDepartment,
    modelTierChoice: chosenTier,
    setModelTier,
    automaticTier,
    resolveProfile,
    snapshot,
    roles,
    roleSupported,
    role: chosen,
    setRole,
    customization,
    setCustomization,
    postId: post,
    setPostId,
    projectId: project,
    setProjectId,
    profile,
    codexPolicySupported: snapshot?.codexReadOnlyAtCreation === true
  }
}
