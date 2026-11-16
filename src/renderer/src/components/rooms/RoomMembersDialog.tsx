import { X } from 'lucide-react'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import type { AgentStateVisualStatus } from '@/lib/agent-status'
import { RoomMemberAddControl } from './RoomMemberAddControl'
import { RoomMemberRenewButton } from './RoomMemberRenewButton'
import type { RoomMemberCandidate } from './room-member-candidates'
import { roomAgentName } from './room-agent-name'

/**
 * 成员管理 from the Room's 「…」 menu: add and remove members, and 換新會話 for one of them.
 * Every change to who is in the Room lives here; the details pane only shows them.
 */
export function RoomMembersDialog({
  open,
  onOpenChange,
  members,
  agentById,
  statusByAgentId,
  busy,
  onRemove,
  onRenew,
  add
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  members: RoomV2Snapshot['members']
  agentById: ReadonlyMap<string, ManagedAgentInstance>
  statusByAgentId: ReadonlyMap<string, AgentStateVisualStatus>
  busy: boolean
  onRemove: (agentId: string) => void
  onRenew: (agentId: string) => Promise<void>
  add: {
    candidates: readonly RoomMemberCandidate[]
    selected: string
    onSelect: (key: string) => void
    onAdd: () => void
    error: string | null
  }
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-room-members-dialog>
        <DialogHeader>
          <DialogTitle>{translate('agentStudio.roomV2.manageMembers', '成员管理')}</DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.roomV2.manageMembersDescription',
              '添加或移出成员；换新会话会让该成员下一条消息开启新的会话。'
            )}
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-1.5">
          {members.map((member) => {
            const name = roomAgentName(agentById, member.agentId)
            return (
              <li
                key={member.agentId}
                data-room-member-row={member.agentId}
                className="flex items-center gap-2 rounded border px-2 py-1.5 text-sm"
              >
                <span className="min-w-0 flex-1 truncate" title={name}>
                  {name}
                </span>
                <RoomMemberRenewButton
                  name={name}
                  disabled={statusByAgentId.get(member.agentId) === 'working'}
                  onRenew={() => onRenew(member.agentId)}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRemove(member.agentId)}
                  title={translate('agentStudio.roomV2.removeMember', '移出成员')}
                  aria-label={`${translate('agentStudio.roomV2.removeMember', '移出成员')} ${name}`}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
        {add.candidates.length > 0 ? (
          <RoomMemberAddControl
            candidates={add.candidates}
            selected={add.selected}
            onSelect={add.onSelect}
            onAdd={add.onAdd}
            busy={busy}
            error={add.error}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
