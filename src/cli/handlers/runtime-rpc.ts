import type { CommandHandler } from '../dispatch'
import { getOptionalJsonFlag, getRequiredStringFlag } from '../flags'
import { RuntimeClientError } from '../runtime/types'
import { readRetryRequestFlag } from '../retry-request-flag'

/** Reuse the original authenticated transport, schema validation and mutation recovery. */
export const RUNTIME_RPC_HANDLERS: Record<string, CommandHandler> = {
  'rpc call': async ({ client, flags }) => {
    const method = getRequiredStringFlag(flags, 'method')
    const orchestrationRequestId = readRetryRequestFlag(flags)
    getRequiredStringFlag(flags, 'params')
    const text = getOptionalJsonFlag(flags, 'params')
    let params: unknown
    try {
      params = JSON.parse(text ?? '')
    } catch {
      // Invalid JSON may contain credentials; describe the flag without echoing its content.
      throw new RuntimeClientError('invalid_argument', '--params must contain valid JSON')
    }
    const reply = orchestrationRequestId
      ? await client.call(method, params, { orchestrationRequestId })
      : await client.call(method, params)
    console.log(JSON.stringify(reply, null, 2))
  }
}
