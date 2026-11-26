import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StandardAcpBridge } from './standard-acp-bridge'

type ControlsReadDeps = {
  agent: string
  bridges: ReadonlyMap<string, StandardAcpBridge>
  opening: ReadonlyMap<string, Promise<StandardAcpBridge>>
  /** Sessions a send or a control change holds; their bridge may be opening right now. */
  writing: ReadonlySet<string>
  /** Not from before a restart of this system's servers. */
  current: (bridge: StandardAcpBridge) => boolean
  open: () => Promise<StandardAcpBridge>
}

/**
 * Reading the pickers needs no Room tools, folder or workspace match, so any healthy open bridge
 * of the session answers. Why: two views of one session with different bindings each reopened it
 * for the other; every open announced new controls, so they restarted the Antigravity server
 * every few seconds and a read landed on a bridge just closed ("bridge_quarantined").
 */
export async function readStandardAcpControls(
  binding: NativeSessionBinding,
  deps: ControlsReadDeps
): Promise<ReturnType<StandardAcpBridge['controls']['read']>> {
  try {
    return await readOnce(binding, deps)
  } catch (error) {
    // Another caller replaced the bridge while this read was loading it; read the new one.
    if (!(error instanceof Error && error.message === `${deps.agent}_bridge_quarantined`)) {
      throw error
    }
    return readOnce(binding, deps)
  }
}

async function readOnce(binding: NativeSessionBinding, deps: ControlsReadDeps) {
  const id = binding.sessionId
  if (deps.writing.has(id)) {
    // Never open or resume for a read while a send holds the session: opening closed the bridge
    // the send was loading, and its prompt failed with "bridge_closed" before reaching the Agent.
    await deps.opening.get(id)?.catch(() => undefined)
    const held = deps.bridges.get(id)
    if (!held || held.isQuarantined()) {
      throw new Error('native_session_busy')
    }
    return held.controls.read()
  }
  const existing = deps.bridges.get(id)
  const healthy =
    existing &&
    !existing.isQuarantined() &&
    existing.hasBrowserIdentity({ agent: binding.agent, sessionId: binding.sessionId }) &&
    !deps.opening.has(id) &&
    deps.current(existing)
  const bridge = existing && (existing.isBusy() || healthy) ? existing : await deps.open()
  if (!bridge.isBusy()) {
    await bridge.resume(bridge.tools)
  }
  return bridge.controls.read()
}
