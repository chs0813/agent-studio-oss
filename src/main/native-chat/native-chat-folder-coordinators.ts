import {
  isUnitLeadMemberPair,
  type UnitLeadMemberDirectory
} from '../../shared/studio-unit-lead-member'

/**
 * A project unit's manager (its lead post) and that unit's own members may work in the shared
 * project directory at the same time. The project directory is shared on purpose; making the
 * manager wait for an executor's turn (or the reverse) leaves the user without an answer while
 * work runs. Members of other units, and two members of the same unit, still take turns.
 */
export function projectFolderPeers(
  directory: UnitLeadMemberDirectory,
  leftAgentId: string,
  rightAgentId: string
): boolean {
  return isUnitLeadMemberPair(directory, leftAgentId, rightAgentId, { projectOnly: true })
}

let peerCheck: (leftAgentId: string, rightAgentId: string) => boolean = () => false

/** Composition root installs the organization lookup; tests and headless hosts keep the default. */
export function configureNativeChatFolderPeers(
  check: (leftAgentId: string, rightAgentId: string) => boolean
): void {
  peerCheck = check
}

export function configureProjectFolderPeers(readDirectory: () => UnitLeadMemberDirectory): void {
  configureNativeChatFolderPeers((left, right) => projectFolderPeers(readDirectory(), left, right))
}

export function areNativeChatFolderPeers(
  leftAgentId: string | null | undefined,
  rightAgentId: string | null | undefined
): boolean {
  if (!leftAgentId || !rightAgentId || leftAgentId === rightAgentId) {
    return false
  }
  try {
    return peerCheck(leftAgentId, rightAgentId)
  } catch {
    // An unreadable directory keeps the conservative folder wait.
    return false
  }
}
