import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { sealStructuredSessionChild } from './structured-session-child-env'

// Why: a Studio chat must browse in Studio's built-in browser (via `orca tab`), which the user sees beside
// the chat; Codex's own browser is invisible there. These are thread-scoped, so Codex run outside Studio
// keeps its native browser.
const CODEX_STUDIO_NATIVE_BROWSER_FEATURES_OFF = {
  'features.browser_use': false,
  'features.browser_use_external': false,
  'features.in_app_browser': false
} as const

/** Codex's shell policy can filter inherited env, so set chat routing keys on the thread. */
export function codexThreadBrowserEnvConfig(
  binding: Pick<NativeSessionBinding, 'workspaceId'> & { sessionId?: string }
): Record<string, string | boolean> {
  const env = sealStructuredSessionChild({}, { ...binding, sessionId: binding.sessionId ?? '' })
  // thread/start does not accept a caller-assigned id. Codex sets CODEX_THREAD_ID on commands.
  env.ORCA_STRUCTURED_CODEX = '1'
  const { PATH: _path, Path: _windowsPath, ...commandEnv } = env
  return {
    ...Object.fromEntries(
      Object.entries(commandEnv).map(([key, value]) => [
        `shell_environment_policy.set.${key}`,
        value
      ])
    ),
    ...CODEX_STUDIO_NATIVE_BROWSER_FEATURES_OFF
  }
}

export function codexAppServerProcessEnv(nativeHome: string) {
  // The app-server is shared. Only a thread's shell commands may carry a chat identity.
  const env = sealStructuredSessionChild(
    { ...process.env, CODEX_HOME: nativeHome },
    { sessionId: '' }
  )
  return { env, envToDelete: Object.keys(process.env).filter((key) => !(key in env)) }
}
