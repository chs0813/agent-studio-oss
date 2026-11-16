import { MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

export function RoomEmptyState({
  error,
  loading,
  onRetry
}: {
  error: string | null
  loading: boolean
  onRetry: () => Promise<void>
}): React.JSX.Element {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <MessageSquare className="size-8 text-muted-foreground" />
      <p className="mt-3 text-sm font-medium">
        {translate('agentStudio.roomV2.selectRoom', '选择或新建一个 Room')}
      </p>
      {error ? (
        <div className="mt-3 space-y-2">
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
          <Button variant="outline" disabled={loading} onClick={() => void onRetry()}>
            {translate('agentStudio.roomV2.refresh', '刷新 Room')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
