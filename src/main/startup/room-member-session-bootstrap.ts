import { isRoomNativeProvider } from '../../shared/room-v2-conversation-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'

/** Longest the Room open waits for the first turn to make the member provable. */
const READY_WAIT_MS = 30_000
const READY_POLL_MS = 500

const BOOTSTRAP_TEXT =
  '（Studio：正在建立你在群聊中使用的工作階段；若曾有舊紀錄，已無法讀取。請只回覆「已就緒」。）'

type Member = Pick<
  ManagedAgentInstance,
  'id' | 'system' | 'workspacePath' | 'providerSession' | 'openClawAgentId'
>

type Dependencies = {
  /** Mints the Agent's private session (or replaces a lost one) and stores it on the Agent. */
  createSession(agent: Member): Promise<{ ok: true; sessionId: string } | { ok: false }>
  adapter(system: string): Pick<NativeSessionAdapter, 'sendWithReceipt'> | undefined
  /** The Room's own owner proof for this member, so readiness never drifts from what it checks. */
  ready(agentId: string): boolean
  sleep?(ms: number): Promise<void>
}

/** Ensure the primary identity through the shared creator, then prove it only if needed.
 * The creator retains an existing identity unless its own adapter proves it lost. */
export async function ensureRoomMemberSession(agent: Member, deps: Dependencies): Promise<void> {
  if (!isRoomNativeProvider(agent.system)) {
    return
  }
  if (deps.ready(agent.id)) {
    return
  }
  const created = await deps.createSession(agent)
  const adapter = deps.adapter(agent.system)
  if (!created.ok) {
    throw new Error('room_native_owner_unavailable')
  }
  if (deps.ready(agent.id) || !adapter?.sendWithReceipt) {
    return
  }
  // The turn itself may run past the Room open window; the record exists once it starts, and the
  // held message is sent as soon as the member's conversation can be opened.
  void adapter
    .sendWithReceipt(
      {
        agent: agent.system,
        sessionId: created.sessionId,
        managedAgentId: agent.id,
        ...(agent.system === 'openclaw' && agent.openClawAgentId
          ? { agentInstanceId: agent.openClawAgentId }
          : {}),
        ...(agent.workspacePath ? { cwd: agent.workspacePath } : {})
      },
      BOOTSTRAP_TEXT
    )
    .catch(() => undefined)
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  for (let waited = 0; waited < READY_WAIT_MS; waited += READY_POLL_MS) {
    await sleep(READY_POLL_MS)
    if (deps.ready(agent.id)) {
      return
    }
  }
}
