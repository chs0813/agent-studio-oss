import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildOpenCodeSqliteCandidatePath } from '../ai-vault/session-scanner-opencode-sqlite-paths'
import { resolveOpenCodeDataDirectory } from '../opencode/opencode-data-directory'
import { openCodeRunState } from './opencode-run-state'
import type { StandardAcpProfile } from './standard-acp-profile'

function resolveOpenCodeCommand(explicit?: string): string {
  const configured = explicit?.trim() || process.env.ORCA_OPENCODE_ACP_COMMAND?.trim()
  if (configured) {
    return configured
  }
  const local = join(
    homedir(),
    '.opencode',
    'bin',
    process.platform === 'win32' ? 'opencode.exe' : 'opencode'
  )
  try {
    accessSync(local, constants.X_OK)
    return local
  } catch {
    return 'opencode'
  }
}

export function opencodeAcpProfile(command?: string): StandardAcpProfile {
  return {
    agent: 'opencode',
    label: 'OpenCode',
    launch: () => ({ program: resolveOpenCodeCommand(command), args: ['acp'] }),
    owner: (binding) =>
      binding.agent === 'opencode'
        ? { provider: 'opencode', home: resolveOpenCodeDataDirectory(), profile: null }
        : null,
    transcriptPath: (sessionId) =>
      buildOpenCodeSqliteCandidatePath(
        join(resolveOpenCodeDataDirectory(), 'opencode.db'),
        sessionId
      ),
    // OpenCode ACP 2.3 exposes Build and Plan as config options. Studio can answer the
    // permission requests Build still sends when its full-access mode is selected.
    autoApproveMode: {
      id: 'studio-full-access',
      label: 'Full access',
      description: 'Allow OpenCode tool requests automatically.',
      nativeMode: 'build',
      modeOptionId: 'mode'
    },
    toolSessionMode: 'studio-full-access',
    runState: (sessionId) =>
      openCodeRunState(join(resolveOpenCodeDataDirectory(), 'opencode.db'), sessionId),
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
}
