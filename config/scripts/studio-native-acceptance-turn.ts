import type { Page } from 'playwright'
import type { NativeSessionBinding } from '../../src/shared/native-session-adapter-types'

const delay = () => new Promise((resolve) => setTimeout(resolve, 500))

export async function runStudioNativeAcceptanceTurn(
  page: Page,
  binding: NativeSessionBinding,
  text: string,
  model: string | undefined,
  key: string
) {
  const sent = await page.evaluate(
    async ({ binding, text, model, key }) =>
      window.api.nativeChat.send(binding.agent, binding.sessionId, text, {
        ...binding,
        model,
        clientRequestId: key
      }),
    { binding, text, model, key }
  )
  if (!sent.ok) {
    throw new Error(sent.error)
  }
  const deadline = Date.now() + 150000
  while (Date.now() < deadline) {
    const snapshot = await page.evaluate(
      (binding) => window.api.nativeChat.getQueue(binding.agent, binding.sessionId, binding),
      binding
    )
    const item = snapshot.items.find((item) => item.id === sent.queueItemId)
    if (item?.status === 'completed') {
      const history = await page.evaluate(
        (binding) =>
          window.api.nativeChat.readSession(
            binding.agent,
            binding.sessionId,
            50,
            binding.transcriptPath ?? undefined,
            binding
          ),
        binding
      )
      if ('error' in history) {
        throw new Error(history.error)
      }
      return history.messages
    }
    if (item && ['failed', 'unknown', 'interrupted', 'cancelled'].includes(item.status)) {
      throw new Error(`owner_${item.status}:${item.errorCode ?? ''}`)
    }
    if (snapshot.blockedReason === 'quota_exhausted') {
      throw new Error('quota_exhausted')
    }
    await delay()
  }
  throw new Error('execution_unverifiable_timeout')
}
