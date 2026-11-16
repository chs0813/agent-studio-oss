import { translate } from '@/i18n/i18n'

export function QuotaResetTime({ resetAt }: { resetAt?: string }): React.JSX.Element {
  const reset = resetAt ? Date.parse(resetAt) : Number.NaN
  if (!Number.isFinite(reset)) {
    return (
      <p>
        {translate(
          'agentStudio.nativeQueue.block.resetUnknown',
          '尚无恢复时间，需通过额度探测确认。'
        )}
      </p>
    )
  }
  const time = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(new Date(reset))
  return (
    <p>
      <time dateTime={resetAt}>
        {translate(
          'agentStudio.nativeQueue.block.resetEstimate',
          '预计 {{time}} 重置；以实际探测为准。',
          { time }
        )}
      </time>
    </p>
  )
}
