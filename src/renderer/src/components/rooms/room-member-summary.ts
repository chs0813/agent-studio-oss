import type { AgentStateVisualStatus } from '@/lib/agent-status'

/**
 * What the details pane's member-status section says about the Room's members.
 *
 * `total` is the roster size, not the number of members the host has spoken about: a member nobody
 * has reported on is still a member.
 */
export type RoomMemberSummary = Readonly<{
  total: number
  /** Members the host last reported as mid-turn. */
  working: number
  /** Members the host last reported as waiting on the operator. */
  attention: number
}>

/**
 * Count the member states a reader can act on.
 *
 * Why only two of the three visual states are counted: the section's summary answers "is anything
 * happening, and is anything stuck on me". A member whose last report was `done` is not holding
 * anything up, so counting it would add noise without changing what the reader does next — and
 * `done` describes the end of that member's last turn, not the end of the Room's work, so a total of
 * finished members would read as a progress bar that never means what it looks like. `done` still
 * shows on that member's own row, where it is attached to the member it describes.
 *
 * Members with no report are counted in `total` and nowhere else. Absence is not a state: the
 * status store clears nothing when contact is lost, so a member with no entry was never observed
 * rather than observed to be idle, and folding that into a count would be a claim the host never
 * made.
 */
export function summarizeRoomMembers(args: {
  memberIds: readonly string[]
  statusByAgentId: ReadonlyMap<string, AgentStateVisualStatus>
}): RoomMemberSummary {
  let working = 0
  let attention = 0
  for (const memberId of args.memberIds) {
    const state = args.statusByAgentId.get(memberId)
    if (state === 'working') {
      working += 1
    } else if (state === 'permission') {
      attention += 1
    }
  }
  return { total: args.memberIds.length, working, attention }
}
