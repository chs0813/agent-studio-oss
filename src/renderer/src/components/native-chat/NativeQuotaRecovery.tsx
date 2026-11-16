import { useState } from 'react'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import type { NativeQuotaRecoveryPreview } from '../../../../shared/native-chat-message-queue'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { QuotaResetTime } from './QuotaResetTime'

/** Shared by private chat and the dashboard; the original queue still previews and authorizes recovery. */
export function NativeQuotaRecovery({
  binding,
  resetAt
}: {
  binding: NativeSessionBinding
  resetAt?: string
}): React.JSX.Element {
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<NativeQuotaRecoveryPreview | null>(null)
  return (
    <>
      <QuotaResetTime resetAt={resetAt} />
      <Button
        variant="link"
        size="xs"
        disabled={checking}
        className="mt-1 h-auto px-0"
        onClick={() => {
          setChecking(true)
          setFailed(false)
          const api = window.api.nativeChat
          const operation = preview
            ? api
                .recoverQuota(
                  binding.agent,
                  binding.sessionId,
                  preview.items.map((item) => item.id),
                  binding
                )
                .then((result) => {
                  setFailed(!result.ok)
                  setPreview(null)
                })
            : api.previewQuotaRecovery(binding.agent, binding.sessionId, binding).then((result) => {
                setPreview(result.items.length ? result : null)
                setFailed(!result.items.length)
              })
          void operation.catch(() => setFailed(true)).finally(() => setChecking(false))
        }}
      >
        {preview
          ? translate('agentStudio.nativeQueue.block.resume', '检查额度并继续')
          : translate('agentStudio.nativeQueue.block.preview', '查看待恢复消息')}
      </Button>
      {preview ? (
        <ul className="scrollbar-sleek max-h-40 space-y-1 overflow-y-auto">
          {preview.items.map((item) => (
            <li key={item.id} className="break-words">
              {readManagedAgentInstances().find((agent) => agent.id === item.managedAgentId)
                ?.displayName ?? item.sessionId}{' '}
              · {item.text}
            </li>
          ))}
        </ul>
      ) : null}
      {failed ? (
        <p role="alert">
          {translate(
            'agentStudio.nativeQueue.block.notRecovered',
            '尚未确认额度恢复，消息继续保留在队列中。'
          )}
        </p>
      ) : null}
    </>
  )
}
