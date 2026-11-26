import { Button } from '@/components/ui/button'
import { projectDepartmentCopy as copy } from '@/i18n/studio-project-department-copy'

/** An existing Studio project, or a local folder that becomes one when the department is made. */
export type ProjectSource = { kind: 'project'; id: string } | { kind: 'folder'; path: string }

const selectClass = 'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm'

function folderName(path: string): string {
  return path.split(/[\\/]/).findLast(Boolean) ?? ''
}

/** Adds the folder as a project (a Git repository when it is one) and returns its id. */
async function addProjectFolder(path: string, name: string): Promise<string> {
  const git = await window.api.repos.add({ path, displayName: name })
  const result =
    'error' in git ? await window.api.repos.add({ path, kind: 'folder', displayName: name }) : git
  if ('error' in result) {
    throw new Error(result.error)
  }
  return result.repo.id
}

/**
 * Makes the project department with its 项目经理 and 项目执行 posts bound to the project; every
 * member seated later works in that folder.
 */
export async function createProjectDepartment(
  parentId: string,
  name: string,
  source: ProjectSource
): Promise<string> {
  const repoId = source.kind === 'project' ? source.id : await addProjectFolder(source.path, name)
  const { unitId } = await window.api.roomV2.createProjectDepartment({ parentId, name, repoId })
  return unitId
}

export function ProjectSourceField({
  projects,
  value,
  disabled,
  onChange
}: {
  projects: readonly { id: string; displayName: string }[]
  value: ProjectSource | null
  disabled: boolean
  onChange: (source: ProjectSource | null, suggestedName: string) => void
}): React.JSX.Element {
  const pick = async () => {
    const path = await window.api.repos.pickDirectory()
    if (path) {
      onChange({ kind: 'folder', path }, folderName(path))
    }
  }
  return (
    <div className="grid gap-1 text-sm">
      {copy('projectSource')}
      <div className="flex gap-2">
        <select
          aria-label={copy('pickProject')}
          className={selectClass}
          disabled={disabled}
          value={value?.kind === 'project' ? value.id : ''}
          onChange={(event) => {
            const project = projects.find((entry) => entry.id === event.target.value)
            onChange(
              project ? { kind: 'project', id: project.id } : null,
              project?.displayName ?? ''
            )
          }}
        >
          <option value="">{copy('pickProject')}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.displayName}
            </option>
          ))}
        </select>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => void pick()}>
          {copy('pickFolder')}
        </Button>
      </div>
      {value?.kind === 'folder' ? (
        <p className="truncate text-xs text-muted-foreground" title={value.path}>
          {value.path}
        </p>
      ) : null}
    </div>
  )
}
