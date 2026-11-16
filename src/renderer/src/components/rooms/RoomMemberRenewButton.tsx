import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'

/**
 * 「換新會話」 for one member: confirmed first, because the member stops remembering what was said
 * in this Room. Its old session is kept by its own system and stays readable there.
 */
export function RoomMemberRenewButton({
  name,
  disabled,
  onRenew
}: {
  name: string
  disabled?: boolean
  onRenew: () => Promise<void>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = translate('agentStudio.roomV2.renewConversation', '换新会话')
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        data-room-member-renew
        onClick={() => setOpen(true)}
        title={label}
        aria-label={`${label} ${name}`}
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      >
        <RotateCcw className="size-3" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {translate('agentStudio.roomV2.renewConversationTitle', '为 {{name}} 换新会话？', {
                name
              })}
            </DialogTitle>
            <DialogDescription>
              {translate(
                'agentStudio.roomV2.renewConversationDescription',
                '下一条消息会为它开启新的会话，它将不再记得之前在这个群聊里说过的内容。旧会话仍保留在原系统中，可以随时查看。'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {translate('agentStudio.roomV2.renewConversationCancel', '取消')}
            </Button>
            <Button
              disabled={busy}
              data-room-member-renew-confirm
              onClick={() => {
                setBusy(true)
                onRenew()
                  .then(() => setOpen(false))
                  .catch((error: unknown) =>
                    toast.error(error instanceof Error ? error.message : String(error))
                  )
                  .finally(() => setBusy(false))
              }}
            >
              {label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
