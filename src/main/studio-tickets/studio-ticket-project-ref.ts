import type { Project } from '../../shared/project-types'
import type { StudioTicket } from '../../shared/studio-ticket'

export type StudioTicketProjectSource = {
  getProjects?(): Pick<Project, 'id' | 'sourceRepoIds' | 'taskWorkspacePolicy'>[]
  getRepos?(): { id: string }[]
}

/** Reads original registration only; it never promotes a provider project ID into a business group. */
export function readStudioTicketProject(
  ticket: Pick<StudioTicket, 'projectRef'>,
  source?: StudioTicketProjectSource | null
) {
  const reference = ticket.projectRef
  if (!reference) {
    return null
  }
  if (!source?.getProjects || !source.getRepos) {
    throw new Error('studio_ticket_project_source_unavailable')
  }
  const project = source.getProjects().find((row) => row.id === reference.projectId)
  if (!project) {
    throw new Error('studio_ticket_project_unregistered')
  }
  if (!project.sourceRepoIds.includes(reference.repoId)) {
    throw new Error('studio_ticket_project_repo_mismatch')
  }
  const repo = source.getRepos().find((row) => row.id === reference.repoId)
  if (!repo) {
    throw new Error('studio_ticket_repo_unregistered')
  }
  return { project, repo, reference }
}
