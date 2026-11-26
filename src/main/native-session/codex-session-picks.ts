import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export type CodexApprovalsReviewer = 'user' | 'auto_review' | 'guardian_subagent'

export const DEFAULT_CODEX_APPROVALS_REVIEWER: CodexApprovalsReviewer = 'auto_review'
// guardian_subagent remains a legacy App Server wire value; new Studio selections use these names.
export const SELECTABLE_CODEX_APPROVALS_REVIEWERS = [
  'auto_review',
  'user'
] as const satisfies readonly CodexApprovalsReviewer[]

/** A managed Agent's Codex choices apply to all of its sessions (chat, Room, DM, ticket). */
export function codexPickKey(binding: NativeSessionBinding): string {
  return binding.managedAgentId ? `agent:${binding.managedAgentId}` : binding.sessionId
}
