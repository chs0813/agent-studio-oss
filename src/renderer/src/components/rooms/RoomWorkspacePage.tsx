import { useState } from 'react'
import { PanelRight, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { RoomTimelineView } from './RoomTimelineView'
import { RoomFactsPanel } from './RoomFactsPanel'
import { StudioTicketList } from '../tickets/StudioTicketList'
import { ticketCopy } from '@/i18n/studio-ticket-copy'
import { RoomMemberStatusPanel } from './RoomMemberStatusPanel'
import { WorkflowReviewDeliveryControl } from '@/components/workflow/WorkflowReviewDeliveryControl'
import { RoomEmptyState } from './RoomEmptyState'
import { RoomMessageComposer } from './RoomMessageComposer'
import { RoomHeaderActions } from './RoomHeaderActions'
import { RoomMembersDialog } from './RoomMembersDialog'
import { RoomSettingsDialog } from './RoomSettingsDialog'
import { createIdempotencyKey } from './use-room-v2-workspace'
import { BusinessDetails, BusinessDetailsButton } from '@/app-shell/business-details-slot'
import { useAppStore } from '@/store'
import { useRoomWorkspace } from './room-workspace-context'
import { roomAgentName } from './room-agent-name'
import { usePendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { RoomPendingMemo } from './RoomPendingMemo'

/**
 * The workspace column for the Room area: the conversation of the Room the list has selected.
 *
 * Why this no longer draws a Room list of its own: the list is what the global navigation selected,
 * so it belongs in the collection column, and the two halves used to sit inside this one component
 * only because nothing above it knew which column was which. What is left here is the workspace —
 * the Room's identity, its members, its timeline and its composer.
 *
 * Why it renders nothing without a provider: the provider is the shell's statement that this area is
 * on screen and that the collection column is hosting the list. Rendering a second, self-hosted copy
 * of the workspace model here would be a second thing that lists Rooms and acknowledges their
 * messages.
 */
export default function RoomWorkspacePage(): React.JSX.Element | null {
  const workspace = useRoomWorkspace()
  const pendingFocus = usePendingRoomFocus()
  const openWorkflowPage = useAppStore((state) => state.openWorkflowPage)
  const [membersOpen, setMembersOpen] = useState(false)
  const [draft, setDraft] = useState<{ roomId: string | null; text: string }>({
    roomId: null,
    text: ''
  })
  if (!workspace) {
    return null
  }
  const { model, settingsOpen, setSettingsOpen, activeMembers, activeMemberIds, agentById } =
    workspace
  const { statusByAgentId, activityByAgentId, directory } = workspace
  const composer = draft.roomId === model.selectedRoomId ? draft.text : ''

  const send = async (targets: readonly string[]): Promise<void> => {
    if (!composer.trim() || model.mutating) {
      return
    }
    const sentRoomId = model.selectedRoomId
    if (targets.some((target) => !activeMemberIds.has(target))) {
      return
    }
    await model.appendMessage(composer, targets)
    setDraft((current) =>
      current.roomId === sentRoomId && current.text === composer
        ? { roomId: sentRoomId, text: '' }
        : current
    )
  }

  return (
    <main
      className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
      data-room-workspace-page
      data-room-detail-pane
    >
      {model.snapshot ? (
        <>
          <header className="flex h-9 shrink-0 items-center gap-3 border-b px-4">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="shrink-0 truncate text-sm font-semibold">
                    {model.snapshot.room.title}
                    <span className="ml-1 font-normal text-muted-foreground">
                      ({activeMembers.length})
                    </span>
                  </h2>
                  {model.snapshot.room.status === 'archived' ? (
                    <Badge variant="outline">
                      {translate('agentStudio.roomV2.archived', '已归档')}
                    </Badge>
                  ) : null}
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {model.snapshot.room.goal ??
                      translate('agentStudio.roomV2.noGoal', '尚未设置 Room 目标')}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <RoomHeaderActions
                refreshing={model.timelineLoading}
                mutating={model.mutating}
                archived={model.snapshot.room.status === 'archived'}
                onRefresh={() => void model.refresh()}
                onEdit={() => setSettingsOpen(true)}
                onDuplicate={() =>
                  void model
                    .duplicateRoom(
                      `${model.snapshot!.room.title} ${translate('agentStudio.roomV2.copySuffix', '副本')}`
                    )
                    .catch(() => undefined)
                }
                onMembers={() => setMembersOpen(true)}
                onArchive={() =>
                  void model
                    .updateRoom({
                      status: model.snapshot!.room.status === 'archived' ? 'active' : 'archived',
                      idempotencyKey: createIdempotencyKey('room-archive')
                    })
                    .catch(() => undefined)
                }
              />
              {/* Why the details entry wears the shell's own right-panel glyph rather than a
                  generic "info" mark: it opens the same pane the titlebar's toggle opens, and a
                  reader who has learned that glyph once should not have to learn a second one for
                  the same destination. */}
              <BusinessDetailsButton
                size="icon-sm"
                aria-label={translate('agentStudio.roomV2.details', 'Room details')}
              >
                <PanelRight />
              </BusinessDetailsButton>
            </div>
          </header>
          <BusinessDetails>
            <section className="p-4" data-room-context-id={model.snapshot.room.id}>
              <h2 className="text-sm font-semibold">{model.snapshot.room.title}</h2>
            </section>
            <RoomMemberStatusPanel
              roomId={model.snapshot.room.id}
              members={activeMembers}
              agentById={agentById}
              statusByAgentId={statusByAgentId}
              activityByAgentId={activityByAgentId}
              onResend={(agentId, eventId) => {
                const body = model.events.find((event) => event.id === eventId)?.body
                if (body) {
                  void model.appendMessage(body, [agentId])
                }
              }}
            />
            <section className="grid gap-2 px-4 pb-4" data-room-tickets>
              <h3 className="text-xs font-medium text-muted-foreground">{ticketCopy('heading')}</h3>
              <StudioTicketList
                roomId={model.snapshot.room.id}
                refreshKey={model.events.at(-1)?.id}
                agentName={(agentId) => roomAgentName(agentById, agentId)}
              />
            </section>
            <RoomFactsPanel
              snapshot={model.snapshot}
              standalone
              onOpenWorkflowRun={openWorkflowPage}
              onRecovered={() => void model.refresh()}
              agentName={(agentId) => roomAgentName(agentById, agentId)}
              onResend={(agentId, body) => model.appendMessage(body, [agentId])}
            />
          </BusinessDetails>
          <RoomMembersDialog
            open={membersOpen}
            onOpenChange={setMembersOpen}
            members={activeMembers}
            agentById={agentById}
            statusByAgentId={statusByAgentId}
            busy={model.mutating}
            onRemove={(agentId) =>
              void model
                .setMember({
                  agentId,
                  present: false,
                  idempotencyKey: createIdempotencyKey('room-member-remove')
                })
                .catch(() => undefined)
            }
            onRenew={async (agentId) => {
              await window.api.roomV2.renewMemberConversation({
                roomId: model.snapshot!.room.id,
                agentId
              })
              await model.refresh()
            }}
            add={{
              candidates: directory.availableAgents,
              selected: directory.memberToAdd,
              onSelect: directory.setMemberToAdd,
              onAdd: () => void directory.addMember(),
              error: directory.memberError
            }}
          />

          {model.error ? (
            <div className="mx-4 mt-3 flex items-center justify-between rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <span>{model.error}</span>
              <Button variant="ghost" size="icon-xs" onClick={model.clearError}>
                <X />
              </Button>
            </div>
          ) : null}

          <div className="px-4 pt-3">
            <WorkflowReviewDeliveryControl roomId={model.snapshot.room.id} />
          </div>

          {pendingFocus?.target.kind === 'decision_memo' &&
          pendingFocus.target.roomId === model.snapshot.room.id ? (
            <RoomPendingMemo events={model.events} />
          ) : (
            <RoomTimelineView
              key={model.snapshot.room.id}
              events={model.events}
              loading={model.timelineLoading}
              onLoadOlder={model.loadOlder}
              agentById={agentById}
              statusByAgentId={statusByAgentId}
            />
          )}

          <RoomMessageComposer
            key={`composer:${model.snapshot.room.id}`}
            archived={model.snapshot.room.status === 'archived'}
            activeMembers={activeMembers}
            agentById={agentById}
            composer={composer}
            mutating={model.mutating}
            onComposerChange={(text) => setDraft({ roomId: model.selectedRoomId, text })}
            onSend={(target) => void send(target).catch(() => undefined)}
            discussion={model.snapshot.room.mode === 'discussion'}
            running={
              model.snapshot.memberActivity?.some((activity) => activity.state === 'working') ??
              false
            }
            onStop={() => {
              const roomId = model.snapshot?.room.id
              if (roomId) {
                void window.api.roomV2
                  .stop(roomId)
                  .then(() => model.refresh())
                  .catch(() => undefined)
              }
            }}
          />
        </>
      ) : (
        <RoomEmptyState error={model.error} loading={model.loading} onRetry={model.refresh} />
      )}

      <RoomSettingsDialog
        brief={model.snapshot?.brief}
        open={settingsOpen}
        room={model.snapshot?.room ?? null}
        members={model.snapshot?.members ?? []}
        agents={model.managedAgents}
        busy={model.mutating}
        error={model.error}
        onOpenChange={setSettingsOpen}
        onSave={model.updateRoom}
      />
    </main>
  )
}
