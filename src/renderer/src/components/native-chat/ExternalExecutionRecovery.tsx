import { useState } from 'react'
import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../../../shared/native-session-adapter-types'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

export function ExternalExecutionRecovery({
  binding
}: {
  binding: NativeSessionBinding
}): React.JSX.Element {
  const [state, setState] = useState<NativeSessionExecutionState | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const act = async (abandon: boolean): Promise<void> => {
    setBusy(true)
    setFailed(false)
    try {
      if (abandon) {
        const result = await window.api.nativeChat.resolveExternalUnknown(
          binding.agent,
          binding.sessionId,
          binding
        )
        setFailed(!result.ok)
        setState(null)
      } else {
        setState(
          await window.api.nativeChat.reviewExternalUnknown(
            binding.agent,
            binding.sessionId,
            binding
          )
        )
      }
    } catch {
      setFailed(true)
      setState(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-2 space-y-1">
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(false)}>
        {translate('agentStudio.nativeQueue.executionReview', '核验宿主执行状态')}
      </Button>
      {state === 'live' ? (
        <p>
          {translate('agentStudio.nativeQueue.executionLive', '宿主仍有活跃执行，消息继续排队。')}
        </p>
      ) : null}
      {state === 'exited' || state === 'unverifiable' ? (
        <>
          <p>
            {state === 'exited'
              ? translate(
                  'agentStudio.nativeQueue.executionExited',
                  '原执行已不在运行。放弃这一轮不会重发旧消息，排队消息将继续。'
                )
              : translate(
                  'agentStudio.nativeQueue.executionUnverifiable',
                  '无法确认原执行是否已结束。放弃会先尝试停止它，不重发旧消息，排队消息将继续。'
                )}
          </p>
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => void act(true)}>
            {translate('agentStudio.nativeQueue.abandonExternal', '放弃这一轮并恢复')}
          </Button>
        </>
      ) : null}
      {failed ? (
        <p role="alert" className="text-destructive">
          {translate(
            'agentStudio.nativeQueue.executionChanged',
            '执行证据不足或状态已变化，未解除暂停；请重新核验。'
          )}
        </p>
      ) : null}
    </div>
  )
}
