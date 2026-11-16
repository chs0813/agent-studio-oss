import { join } from 'node:path'
import { WorkBuddyAcpSessionAdapter, type WorkBuddyAdapterOptions } from './workbuddy-acp'
import { getWorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'
import {
  ensureWorkBuddyDesktopSession,
  setWorkBuddyDesktopSessionModel
} from './workbuddy-original-registration'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { WorkBuddyRuntime } from './workbuddy-runtime'

/**
 * Why: the desktop registration drives private exports of specific WorkBuddy releases. Another
 * release, or a session that could not be registered because of it, must not stop the session
 * from working: the CLI owns it, only the listing in WorkBuddy's own app is missing.
 */
const OPTIONAL_REGISTRATION_FAILURES = new Set([
  'workbuddy_original_owner_version_unsupported',
  'workbuddy_original_session_unavailable'
])

async function tolerateUnregisteredRelease(operation: Promise<void>): Promise<void> {
  try {
    await operation
  } catch (error) {
    if (!(error instanceof Error) || !OPTIONAL_REGISTRATION_FAILURES.has(error.message)) {
      throw error
    }
    console.warn(`[workbuddy] desktop registration skipped: ${error.message}`)
  }
}

/** Use the original product home for both the SDK and its desktop identity lookup. */
export function createWorkBuddyDesktopAdapter(
  options: Omit<
    WorkBuddyAdapterOptions,
    'readDesktopSession' | 'desktopSession' | 'resolveRuntime'
  > &
    Partial<Pick<WorkBuddyAdapterOptions, 'resolveRuntime'>> & {
      registerDesktopSession?: typeof ensureWorkBuddyDesktopSession
    } = {}
) {
  let providerHome: string | undefined
  let originalRuntime: WorkBuddyRuntime | undefined
  const adapter = new WorkBuddyAcpSessionAdapter({
    ...options,
    persistModelSelection:
      options.persistModelSelection ??
      (async (binding, model) => {
        const runtime =
          originalRuntime ?? (await (options.resolveRuntime ?? resolveInstalledWorkBuddyRuntime)())
        await tolerateUnregisteredRelease(setWorkBuddyDesktopSessionModel(runtime, binding, model))
      }),
    resolveRuntime: async () => {
      const runtime = await (options.resolveRuntime ?? resolveInstalledWorkBuddyRuntime)()
      providerHome = runtime.providerHome
      originalRuntime = runtime
      return runtime
    },
    readDesktopSession: (sessionId) =>
      providerHome && sessionId.trim()
        ? getWorkBuddyDesktopSession(join(providerHome, 'workbuddy.db'), sessionId)
        : null
  })
  return Object.assign(adapter, {
    async ensureCreatedSession(binding: NativeSessionBinding): Promise<void> {
      const runtime =
        originalRuntime ?? (await (options.resolveRuntime ?? resolveInstalledWorkBuddyRuntime)())
      await tolerateUnregisteredRelease(
        (options.registerDesktopSession ?? ensureWorkBuddyDesktopSession)(runtime, binding)
      )
    }
  })
}
