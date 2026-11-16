export type ProjectGroupCreatedFrom = 'manual' | 'folder-scan' | 'migration'

export type ProjectGroup = {
  id: string
  name: string
  parentPath: string | null
  /** SSH target ID for folder-backed groups imported from a remote root. */
  connectionId?: string | null
  /** Renderer-owned host stamp for groups fetched from a runtime environment. */
  executionHostId?: string | null
  parentGroupId: string | null
  createdFrom: ProjectGroupCreatedFrom
  tabOrder: number
  /**
   * Persisted and round-tripped through the group-update IPC, but nothing reads it and nothing
   * ever writes `true`. The workspace tree's collapse state is the store's `collapsedGroups`,
   * read in `worktree-list/grouping/group-sections.ts`, and that is the only collapse state the
   * tree renders from.
   *
   * Why this note rather than a deletion: dropping a persisted field belongs with the on-disk
   * parse in `shared/project-groups.ts` and the two update schemas, not with a layout change.
   * Why the note at all: wiring this field up to "remember which groups are collapsed" would
   * give the tree a second collapse state that can disagree with `collapsedGroups`, which is the
   * duplicated responsibility the repo's guidelines forbid.
   */
  isCollapsed: boolean
  color: string | null
  createdAt: number
  updatedAt: number
}

export type NestedRepoScanOptions = {
  maxDepth?: number
  maxRepos?: number
  timeoutMs?: number | null
}

export type NestedRepoCandidate = {
  path: string
  displayName: string
  depth: number
}

export type NestedRepoScanResult = {
  selectedPath: string
  selectedPathKind: 'git_repo' | 'non_git_folder'
  repos: NestedRepoCandidate[]
  truncated: boolean
  timedOut: boolean
  stopped: boolean
  durationMs: number
  maxDepth: number
  maxRepos: number
  timeoutMs: number | null
}

export type ProjectGroupImportMode = 'group' | 'separate'

export type ProjectGroupImportProjectResult = {
  path: string
  projectId?: string
  status: 'imported' | 'already-known' | 'failed'
  error?: string
}

export type ProjectGroupImportResult = {
  group?: ProjectGroup
  projects: ProjectGroupImportProjectResult[]
  importedCount: number
  alreadyKnownCount: number
  failedCount: number
}
