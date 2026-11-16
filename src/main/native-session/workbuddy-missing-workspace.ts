import { stat } from 'node:fs/promises'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'

export async function canRecoverWorkBuddyMissingWorkspace(
  binding: NativeSessionBinding,
  original: WorkBuddyDesktopSession
): Promise<boolean> {
  if (
    !binding.managedAgentId ||
    binding.sourceSessionId ||
    original.deletedAtMs !== null ||
    !['completed', 'error'].includes(original.desktopStatus ?? '')
  ) {
    return false
  }
  try {
    await stat(original.cwd)
    return false
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error
    }
  }
  return Boolean(binding.cwd && (await stat(binding.cwd)).isDirectory())
}

export function workBuddyWorkspaceRecoveryPreservesIdentity(
  original: WorkBuddyDesktopSession,
  current: WorkBuddyDesktopSession
): boolean {
  return (
    original.sessionId === current.sessionId &&
    original.createdAtMs === current.createdAtMs &&
    original.model === current.model &&
    original.effort === current.effort &&
    original.permissionMode === current.permissionMode &&
    original.expertId === current.expertId &&
    original.expertMarketplace === current.expertMarketplace &&
    original.expertRuntimeIdentity === current.expertRuntimeIdentity &&
    original.deletedAtMs === current.deletedAtMs
  )
}
