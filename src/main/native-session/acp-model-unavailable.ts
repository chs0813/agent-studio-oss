import { AcpRequestError } from './acp-json-rpc-connection'

// Antigravity: "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M525: model not found".
const MODEL_UNAVAILABLE = /unknown model key|model[^\n]{0,80}not found|model_not_found/i

/**
 * A turn that failed because the agent's process no longer knows the session's model.
 *
 * Why: an ACP server keeps its model list in memory and refreshes it while it runs. Antigravity
 * dropped a model it had just accepted (Gemini 4 Hydrogen) from one refresh, ten minutes into a
 * turn, while `agy models` still listed it; every later turn in that process failed the same way,
 * though the account was signed in. A fresh process loads the list again, and when the model is
 * really gone, the session's remembered choice is skipped and the agent's default model is used.
 * The caller retires the process; this returns the error the person sees instead.
 */
export function acpModelUnavailableFailure(error: unknown, label: string): AcpRequestError | null {
  const message = error instanceof Error ? error.message : String(error)
  if (!MODEL_UNAVAILABLE.test(message)) {
    return null
  }
  return new AcpRequestError(
    `${message}\n\n${label} 的进程暂时找不到这个会话的模型（它运行中刷新的模型列表少了这一项），` +
      '不是登录问题。Studio 已停用这个进程，重新发送会在新进程中继续；若模型确实已下线，会改用默认模型。'
  )
}
