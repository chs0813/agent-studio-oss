import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { Repo } from '../../shared/repo-types'
import { getProjectIdentityKey } from '../../shared/project-host-setup-projection'

const id = z.string().trim().min(1).max(160)
export const ProjectDepartmentCreateSchema = z
  .object({
    parentId: id,
    name: z.string().trim().min(1).max(80),
    /** The added repository or folder the project works in. */
    repoId: id
  })
  .strict()

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
  repos: () => readonly Pick<Repo, 'id' | 'path' | 'upstream' | 'repoIcon' | 'gitRemoteIdentity'>[]
}

const short = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 12)

export const PROJECT_MANAGER_DUTIES =
  '直接对接用户，需要其他系统意见时私信或开简短群聊；方案定下后自己招聘组员（studio_request_hire，用户审批），拆分任务、分派、验收、返工、交付。默认私信沟通；长内容写入派发/交付 md 文件，私信只发路径和摘要；项目内不用工单。'
export const PROJECT_MEMBER_DUTIES =
  '接项目经理分派的任务，按验收标准完成并交付。默认私信沟通；长内容写入交付 md 文件，私信只发路径和摘要。'

/**
 * A project department: a unit under the chosen parent bound to the project's directory, with a
 * 项目经理 post that leads it and a 项目执行 post that reports to the manager. People are seated
 * afterwards; their default directory follows the project. A unit of that name under the same
 * parent is returned as it is, with the project attached if it had none.
 */
export function createProjectDepartment(deps: Dependencies, input: unknown): { unitId: string } {
  const request = ProjectDepartmentCreateSchema.parse(input)
  // The project picker offers projects (`repo:<id>`, `git:…`, `github:…`); the folder picker a
  // repo id. Both name the same directory.
  const repo = deps
    .repos()
    .find((entry) => entry.id === request.repoId || getProjectIdentityKey(entry) === request.repoId)
  if (!repo) {
    throw new Error('studio_project_directory_not_found')
  }
  const projectId = getProjectIdentityKey(repo)
  const directory = deps.directory()
  const units = directory.organizationUnits ?? []
  const parent = units.find((unit) => unit.id === request.parentId)
  if (!parent) {
    throw new Error('managed_agent_structure_parent_not_found')
  }
  const existing = units.find(
    (unit) => unit.parentId === parent.id && unit.name.trim() === request.name
  )
  if (existing) {
    if (!existing.projectId) {
      deps.saveStructure({
        expectedRevision: directory.revision,
        organizationUnits: units.map((unit) =>
          unit.id === existing.id ? { ...unit, projectId } : unit
        ),
        roles: directory.roles,
        structurePositions: directory.structurePositions ?? [],
        appointments: []
      })
    }
    return { unitId: existing.id }
  }
  const unitId = `unit-project-${short(`${parent.id}:${request.name}`)}`
  const managerId = `${unitId}-post-0`
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: [
      ...units,
      {
        id: unitId,
        name: request.name,
        kind: parent.kind === 'group' ? 'department' : 'team',
        parentId: parent.id,
        leadRoleId: managerId,
        projectId
      }
    ],
    roles: [
      ...directory.roles,
      {
        id: managerId,
        name: '项目经理',
        responsibilities: PROJECT_MANAGER_DUTIES,
        organizationUnitId: unitId,
        managerRoleId: parent.leadRoleId ?? null
      },
      {
        id: `${unitId}-post-1`,
        name: '项目执行',
        responsibilities: PROJECT_MEMBER_DUTIES,
        organizationUnitId: unitId,
        managerRoleId: managerId
      }
    ],
    structurePositions: directory.structurePositions ?? [],
    appointments: []
  })
  return { unitId }
}
