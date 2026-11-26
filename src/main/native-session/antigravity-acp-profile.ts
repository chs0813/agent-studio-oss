import { join } from 'node:path'
import {
  antigravityServerHome,
  resolveAntigravityAcpLaunchSync
} from '../antigravity-acp/antigravity-acp-install'
import { antigravityNativeAcp } from '../antigravity-acp/antigravity-native-acp'
import {
  antigravityAccountStore,
  antigravityAcpLaunchEnv
} from '../antigravity-acp/antigravity-account-store'
import { antigravityRunState } from './antigravity-run-state'
import type { StandardAcpProfile } from './standard-acp-profile'

/**
 * Antigravity through Google's own ACP server, the one Zed and other editors run. The server
 * keeps conversations and the Google login under its own home; Studio only supplies the binary
 * it installed. A Room conversation runs unattended: Turbo on `agy acp`, as in Antigravity
 * itself; Auto Edit (edits proceed, commands still ask) on the downloaded server.
 */
export function antigravityAcpProfile(userData: () => string): StandardAcpProfile {
  // `agy acp` offers the plan's full model list; the downloaded server only the free tier's.
  const native = antigravityNativeAcp()
  const serverHome = antigravityServerHome()
  const home = native?.home ?? serverHome
  return {
    agent: 'antigravity',
    label: 'Antigravity',
    launch: () => {
      if (native) {
        return { program: native.program, args: native.args }
      }
      const launch = resolveAntigravityAcpLaunchSync(userData())
      if (!launch) {
        throw new Error('antigravity_acp_not_installed')
      }
      // A saved account switch puts its login in the home; file storage makes the server read it.
      return {
        ...launch,
        env: antigravityAcpLaunchEnv(antigravityAccountStore(userData(), serverHome))
      }
    },
    owner: (binding) =>
      binding.agent === 'antigravity' ? { provider: 'antigravity', home, profile: null } : null,
    // Antigravity announces "Run create_file?" (pending) to ask, runs the tool under a new id,
    // then marks the first one failed: "Tool call was approved but never executed."
    isApprovalShadowCall: (update) =>
      update.status === 'pending' &&
      typeof update.title === 'string' &&
      /^Run .+\?$/.test(update.title),
    // Antigravity's own default is Turbo; `agy acp` has no such mode, so Studio supplies it.
    ...(native
      ? {
          autoApproveMode: {
            id: 'turbo',
            label: 'Turbo',
            description: 'Run all commands without restrictions.',
            nativeMode: 'accept-edits'
          }
        }
      : {}),
    toolSessionMode: native ? 'turbo' : 'auto_edit',
    transcriptPath: (sessionId) => join(home, 'conversations', `${sessionId}.db`),
    runState: (sessionId) => antigravityRunState(join(home, 'conversations'), sessionId),
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
}
