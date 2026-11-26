import { isGrokRoomMcpCallMethod, type GrokAcpMcpServer } from './grok-acp-mcp'
import type { GrokAcpJsonRpcFrame } from './grok-acp-support'

export const GROK_GENERAL_PERMISSION_OUTCOME = 'cancelled' as const

/**
 * The one-time allow option of a Grok permission prompt, for a session running bypassPermissions.
 * Grok still asks there about shell commands it cannot split (`$(...)`, subshells, `&`) whenever
 * Bash deny rules exist, and it reads them from ~/.claude/settings.json; Claude and Codex in full
 * access run such commands without asking (2026-11-19, 永安 D9 waited on dozens of prompts).
 */
export function grokBypassAllowOptionId(params: unknown): string | null {
  const options =
    params && typeof params === 'object' && 'options' in params && Array.isArray(params.options)
      ? params.options
      : []
  for (const option of options) {
    if (option?.kind === 'allow_once' && typeof option.optionId === 'string') {
      return option.optionId
    }
  }
  return null
}

export async function respondToGrokAcpServerRequest(
  frame: GrokAcpJsonRpcFrame,
  mcp: GrokAcpMcpServer | null,
  respond: (frame: Record<string, unknown>) => void,
  requestApproval?: (params: unknown) => Promise<string | null>
): Promise<void> {
  try {
    if (isGrokRoomMcpCallMethod(frame.method) && mcp) {
      respond({ jsonrpc: '2.0', id: frame.id, result: await mcp.handle(frame.params) })
      return
    }
    if (frame.method === 'session/request_permission') {
      const optionId =
        mcp?.permissionOptionId(frame.params) ?? (await requestApproval?.(frame.params))
      if (optionId) {
        respond({
          jsonrpc: '2.0',
          id: frame.id,
          result: { outcome: { outcome: 'selected', optionId } }
        })
        return
      }
      if (process.env.ORCA_ROOM_PERMISSION_TRACE === '1') {
        const toolCall = frame.params?.toolCall
        const rawInput =
          toolCall && typeof toolCall === 'object' && 'rawInput' in toolCall
            ? toolCall.rawInput
            : null
        const toolName =
          rawInput && typeof rawInput === 'object' && 'tool_name' in rawInput
            ? rawInput.tool_name
            : null
        console.warn('[grok-room-permission] declined', {
          hasMcp: Boolean(mcp),
          roomQualified: typeof toolName === 'string' && toolName.includes('__room_'),
          variant:
            rawInput && typeof rawInput === 'object' && 'variant' in rawInput
              ? rawInput.variant
              : null
        })
      }
      // Why: Room grants authorize only Studio-owned tools; they cannot approve provider tools.
      respond({
        jsonrpc: '2.0',
        id: frame.id,
        result: { outcome: { outcome: GROK_GENERAL_PERMISSION_OUTCOME } }
      })
      return
    }
    respond({
      jsonrpc: '2.0',
      id: frame.id,
      error: { code: -32601, message: 'Method not found' }
    })
  } catch {
    respond({
      jsonrpc: '2.0',
      id: frame.id,
      error: { code: -32603, message: 'Native tool execution failed' }
    })
  }
}
