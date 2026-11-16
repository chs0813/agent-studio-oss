import { useAppStore } from '@/store'
import { recognizeAgentProcess } from '../../../../shared/agent-process-recognition'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { isRuntimeSystem } from '../../../../shared/session-runtime-types'

const PROBE_TIMEOUT_MS = 1_500

/** The PTY's foreground process; a failed or slow probe rejects, so the tab is kept. */
async function probeForegroundProcess(ptyId: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      window.api.pty.getForegroundProcess(ptyId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('probe_timeout')), PROBE_TIMEOUT_MS)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Retires saved chat tabs the window never loaded — those in the hidden floating terminal
 * — whose saved terminals no longer run their Agent.
 *
 * Why separate from the loaded-tab pass: those tabs are only in the saved session, so the
 * store holds neither them nor their PTY ids; the evidence is the saved PTY ids probed
 * against the current daemon. A failed probe keeps the tab.
 */
export async function retireUnloadedChatTabs(): Promise<number> {
  const session = await window.api.session.get()
  const loaded = new Set(
    Object.values(useAppStore.getState().tabsByWorktree)
      .flat()
      .map((tab) => tab.id)
  )
  const instances = await window.api.managedAgents.list()
  const systems = new Map(instances.map((instance) => [instance.id, instance.system]))
  const retiredTabs: { worktreeId: string; tabId: string }[] = []
  for (const tab of session.tabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID] ?? []) {
    const agent =
      tab.launchAgent ?? (tab.managedAgentId ? systems.get(tab.managedAgentId) : undefined)
    if (
      loaded.has(tab.id) ||
      tab.viewMode !== 'chat' ||
      !isRuntimeSystem(agent) ||
      !tab.initialProviderSession?.id
    ) {
      continue
    }
    const ptyIds = new Set(
      [
        tab.ptyId,
        ...Object.values(session.terminalLayoutsByTabId?.[tab.id]?.ptyIdsByLeafId ?? {})
      ].filter((ptyId): ptyId is string => Boolean(ptyId))
    )
    const live = await Promise.all([...ptyIds].map((ptyId) => probeForegroundProcess(ptyId))).then(
      (processes) => processes.some((name) => recognizeAgentProcess(name)?.agent === agent),
      () => true
    )
    if (!live) {
      retiredTabs.push({ worktreeId: tab.worktreeId, tabId: tab.id })
    }
  }
  if (retiredTabs.length > 0) {
    await window.api.session.retireIdleChatTabs?.(retiredTabs)
  }
  return retiredTabs.length
}
