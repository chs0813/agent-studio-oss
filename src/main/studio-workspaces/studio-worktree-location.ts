import { isAbsolute } from 'node:path'
import {
  StudioWorkspaceOwnerSchema,
  type StudioWorkspaceOwner
} from '../../shared/studio-workspace-owner'

/** Main-owned creation hint, not part of public worktree RPC or global repository settings. */
export type StudioWorktreeLocation = { workspaceRoot: string; owner: StudioWorkspaceOwner }

export function validateStudioWorktreeLocation(
  value: StudioWorktreeLocation
): StudioWorktreeLocation {
  if (
    !value.workspaceRoot.trim() ||
    !isAbsolute(value.workspaceRoot) ||
    value.workspaceRoot.includes('\0')
  ) {
    throw new Error('studio_worktree_root_invalid')
  }
  return {
    workspaceRoot: value.workspaceRoot,
    owner: StudioWorkspaceOwnerSchema.parse(value.owner)
  }
}

export function validateStudioWorktreeRoute(
  location: StudioWorktreeLocation | undefined,
  kind: string
): void {
  if (!location) {
    return
  }
  if (kind !== 'local') {
    throw new Error('studio_worktree_remote_location_unsupported')
  }
  validateStudioWorktreeLocation(location)
}
