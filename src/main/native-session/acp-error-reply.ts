import { AcpRequestError } from './acp-json-rpc-connection'

// Antigravity: "⚠ UNAUTHENTICATED (code 401): Request had invalid authentication credentials. …"
const PROVIDER_ERROR_REPLY = /^\s*⚠️?\s*([A-Z][A-Z_]{2,}) \(code (\d{3})\):/
const CREDENTIAL = new Set(['UNAUTHENTICATED', 'PERMISSION_DENIED'])

/**
 * A turn whose closing reply is the agent's own fatal error rather than an answer.
 *
 * Why: Antigravity ends a turn its backend aborted with stopReason "end_turn" and the error
 * printed as the last assistant text. Studio took it as the answer: the turn was "completed" and
 * the error line went to the requesting Agent as the reply to its task. Seen 2026-11-25: a turn
 * running across its access token's expiry (tokens last an hour) got 401 although the process had
 * already refreshed the token and the sign-in stayed valid. The caller fails the turn with this
 * error and retires the process, so the next send starts with the current credential.
 */
export function acpErrorReplyFailure(reply: string, label: string): AcpRequestError | null {
  const match = PROVIDER_ERROR_REPLY.exec(reply)
  if (!match) {
    return null
  }
  const text = reply.trim()
  if (!CREDENTIAL.has(match[1]!) && match[2] !== '401' && match[2] !== '403') {
    return new AcpRequestError(text)
  }
  return new AcpRequestError(
    `${text}\n\n${label} 的服务端拒绝了这一轮使用的登录凭证，任务在中途被终止、没有完成。` +
      '常见原因是长任务跨过了访问令牌的到期时间。Studio 已停用这个进程，发一条跟进会用新进程和当前登录继续；' +
      '若新进程仍报同样的错，再在终端重新登录。'
  )
}
