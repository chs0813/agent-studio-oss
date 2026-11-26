import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-environment'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { prependOrcaCliDirToChildPath } from '../cli/orca-cli-child-path'
import { AGENT_HOOK_RUNTIME_ENV_KEYS } from '../ipc/pty/host-env/spawn-env-keys'

const INHERITED_IDENTITY_KEYS = [
  'ORCA_PANE_KEY',
  'ORCA_TAB_ID',
  'ORCA_WORKTREE_ID',
  'ORCA_WORKSPACE_ID',
  'ORCA_TERMINAL_HANDLE',
  'ORCA_AGENT_LAUNCH_TOKEN',
  'ORCA_AGENT_SESSION_ID',
  'ORCA_AGENT_WORKSPACE_ID',
  'ORCA_CLI_COMMAND',
  'ORCA_USER_DATA_PATH',
  'ORCA_STRUCTURED_CODEX',
  'ORCA_AGENT_PANE',
  'ORCA_AGENT_LAUNCH',
  'ORCA_AGENT_SESSION_SPAWN_TOKEN',
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
]

export function sealStructuredSessionChild(
  inherited: NodeJS.ProcessEnv,
  binding: Pick<NativeSessionBinding, 'sessionId' | 'workspaceId'>
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined && !INHERITED_IDENTITY_KEYS.includes(name.toUpperCase())) {
      env[name] = value
    }
  }
  if (binding.sessionId) {
    env.ORCA_AGENT_SESSION_ID = binding.sessionId
  }
  if (binding.workspaceId) {
    env.ORCA_AGENT_WORKSPACE_ID = binding.workspaceId
  }
  env.ORCA_STRUCTURED_SESSION = '1'
  env.ORCA_ENVIRONMENT = ''
  env.ORCA_PAIRING_CODE = ''
  env.ORCA_REMOTE_PAIRING = ''
  if (hasAppEnvironment()) {
    const app = getAppEnvironment()
    const userDataPath = app.getPath('userData')
    env.ORCA_USER_DATA_PATH = userDataPath
    const command = prependOrcaCliDirToChildPath(env, {
      isPackaged: app.isPackaged(),
      userDataPath,
      resourcesPath: process.resourcesPath
    })
    if (command) {
      env.ORCA_CLI_COMMAND = command
    }
  }
  return env
}
