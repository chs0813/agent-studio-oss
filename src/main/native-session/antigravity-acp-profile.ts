import { join } from 'node:path'
import {
  antigravityAcpHome,
  resolveAntigravityAcpLaunchSync
} from '../antigravity-acp/antigravity-acp-install'
import {
  antigravityAccountStore,
  antigravityAcpLaunchEnv
} from '../antigravity-acp/antigravity-account-store'
import type { StandardAcpProfile } from './standard-acp-profile'

/**
 * Antigravity through Google's own ACP server, the one Zed and other editors run. The server
 * keeps conversations and the Google login under its own home; Studio only supplies the binary
 * it installed. A Room conversation runs unattended, so it uses Auto Edit: edits proceed and
 * commands still ask.
 */
export function antigravityAcpProfile(userData: () => string): StandardAcpProfile {
  const home = antigravityAcpHome()
  return {
    agent: 'antigravity',
    label: 'Antigravity',
    launch: () => {
      const launch = resolveAntigravityAcpLaunchSync(userData())
      if (!launch) {
        throw new Error('antigravity_acp_not_installed')
      }
      // A saved account switch puts its login in the home; file storage makes the server read it.
      return { ...launch, env: antigravityAcpLaunchEnv(antigravityAccountStore(userData(), home)) }
    },
    owner: (binding) =>
      binding.agent === 'antigravity' ? { provider: 'antigravity', home, profile: null } : null,
    // Antigravity announces "Run create_file?" (pending) to ask, runs the tool under a new id,
    // then marks the first one failed: "Tool call was approved but never executed."
    isApprovalShadowCall: (update) =>
      update.status === 'pending' &&
      typeof update.title === 'string' &&
      /^Run .+\?$/.test(update.title),
    toolSessionMode: 'auto_edit',
    transcriptPath: (sessionId) => join(home, 'conversations', `${sessionId}.db`),
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
}
