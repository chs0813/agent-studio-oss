import { join } from 'node:path'
import type { RuntimeListParams, RuntimeSessionItem } from '../../shared/session-runtime-types'
import { resolveInstalledWorkBuddyRuntime } from '../native-session/workbuddy-installed-runtime'
import { listWorkBuddyDesktopSessions } from '../native-session/workbuddy-desktop-sessions'

/** Discovery reads metadata only; opening a row later owns native session recovery. */
export async function listWorkBuddyRuntimeSessions(
  params: RuntimeListParams
): Promise<RuntimeSessionItem[]> {
  const runtime = await resolveInstalledWorkBuddyRuntime()
  return listWorkBuddyDesktopSessions(join(runtime.providerHome, 'workbuddy.db'), {
    limit: params.limit ?? 100
  }).map((session) => ({
    session_id: session.sessionId,
    nativeArchive: {
      agent: 'workbuddy',
      sessionId: session.sessionId,
      filePath: join(runtime.providerHome, 'workbuddy.db'),
      executionHostId: 'local',
      archived: session.desktopStatus?.toLowerCase() === 'archived'
    },
    title: session.displayName,
    cwd: session.cwd,
    model: session.model,
    agent_id: session.expertId,
    transport: 'acp',
    created_at: new Date(session.createdAtMs).toISOString(),
    modified_at: new Date(session.lastActivityAtMs ?? session.updatedAtMs).toISOString()
  }))
}
