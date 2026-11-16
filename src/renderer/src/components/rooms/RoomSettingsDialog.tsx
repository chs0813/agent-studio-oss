import type { RoomBrief } from '../../../../shared/room-v2-brief'
import { RoomBriefEditor, type RoomBriefEdit } from './RoomBriefEditor'
import { useEffect, useRef, useState } from 'react'

import type { RoomV2, RoomV2Member } from '../../../../shared/room-v2-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { translate } from '@/i18n/i18n'
import { createIdempotencyKey } from './use-room-v2-workspace'
import { RoomAgentGrantControls } from './RoomAgentGrantControls'
import { RoomDepartmentField } from './RoomDepartmentField'
import { RoomModeSettings, type RoomMode, type RoomModeOverrides } from './RoomModeSettings'
import { roomAgentName } from './room-agent-name'

const NO_OVERRIDES: RoomModeOverrides = {
  askLimit: null,
  discussionMaxRounds: null,
  discussionMaxMessages: null
}

export function RoomSettingsDialog({
  open,
  room,
  members,
  brief,
  agents,
  busy,
  error,
  onOpenChange,
  onSave
}: {
  open: boolean
  room: RoomV2 | null
  brief?: RoomBrief | null
  members: readonly RoomV2Member[]
  agents: readonly ManagedAgentInstance[]
  busy: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onSave: (request: {
    title: string
    briefSummary?: string
    briefParentId?: string | null
    goal: string | null
    defaultPolicy: RoomV2['defaultPolicy']
    mode: RoomMode
    discussionRoundTrips: number | null
    discussionMaxRounds: number | null
    discussionMaxMessages: number | null
    allowAgentMentionAll: boolean
    idempotencyKey: string
  }) => Promise<void>
}): React.JSX.Element {
  const briefEdit = useRef<(RoomBriefEdit & { roomId: string }) | null>(null)
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [mode, setMode] = useState<RoomMode>('group')
  const [overrides, setOverrides] = useState<RoomModeOverrides>(NO_OVERRIDES)
  const [mentionAll, setMentionAll] = useState(false)
  const currentModerator =
    members.find((member) => member.status === 'active' && member.role === 'moderator')?.agentId ??
    ''
  const [moderator, setModerator] = useState('')
  const initializedRoomRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open) {
      initializedRoomRef.current = null
      briefEdit.current = null
    } else if (room && initializedRoomRef.current !== room.id) {
      initializedRoomRef.current = room.id
      setTitle(room.title)
      setGoal(room.goal ?? '')
      setMode(room.mode ?? 'group')
      setOverrides({
        askLimit: room.discussionRoundTrips ?? null,
        discussionMaxRounds: room.discussionMaxRounds ?? null,
        discussionMaxMessages: room.discussionMaxMessages ?? null
      })
      setMentionAll(room.allowAgentMentionAll === true)
      setModerator(currentModerator)
    }
  }, [open, room, currentModerator])

  const agentsById = new Map(agents.map((agent) => [agent.id, agent]))
  const save = async (): Promise<void> => {
    if (!room || !title.trim() || busy) {
      return
    }
    const edit = briefEdit.current
    await onSave({
      title: title.trim(),
      ...(edit?.roomId === room.id
        ? { briefSummary: edit.summary, briefParentId: edit.parentId }
        : {}),
      goal: goal.trim() || null,
      // Group mode is the @ rules: members may always ask each other with @.
      defaultPolicy: 'bounded_discussion',
      mode,
      discussionRoundTrips: overrides.askLimit,
      discussionMaxRounds: overrides.discussionMaxRounds,
      discussionMaxMessages: overrides.discussionMaxMessages,
      allowAgentMentionAll: mentionAll,
      idempotencyKey: createIdempotencyKey('room-update')
    })
    if (moderator !== currentModerator) {
      await window.api.roomV2.setModerator(room.id, moderator || null)
    }
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="scrollbar-sleek max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{translate('agentStudio.roomV2.settings', 'Room 设置')}</DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.roomV2.settingsDescription',
              '修改名称、目标、默认发言策略和 Agent 协作权限。'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="room-v2-edit-title">
              {translate('agentStudio.roomV2.name', 'Room 名称')}
            </Label>
            <Input
              id="room-v2-edit-title"
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="room-v2-edit-goal">
              {translate('agentStudio.roomV2.goal', '目标')}
            </Label>
            <textarea
              id="room-v2-edit-goal"
              maxLength={2_000}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              className="scrollbar-sleek min-h-20 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </div>
          {room && brief !== undefined ? (
            <RoomBriefEditor
              key={room.id}
              brief={brief}
              disabled={busy}
              onChange={(edit) => {
                briefEdit.current = { ...edit, roomId: room.id }
              }}
            />
          ) : null}
          {room ? <RoomDepartmentField roomId={room.id} disabled={busy} /> : null}
          <RoomModeSettings
            id="room-v2-edit-mode"
            mode={mode}
            onModeChange={setMode}
            overrides={overrides}
            onOverridesChange={setOverrides}
            allowMentionAll={mentionAll}
            onAllowMentionAllChange={setMentionAll}
            disabled={busy}
          />
          {mode === 'discussion' ? (
            <div className="space-y-1.5">
              <Label htmlFor="room-v2-edit-moderator">
                {translate('agentStudio.roomV2.moderator', '主持人')}
              </Label>
              <select
                id="room-v2-edit-moderator"
                data-room-moderator
                value={moderator}
                disabled={busy}
                onChange={(event) => setModerator(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">
                  {translate('agentStudio.roomV2.moderatorNone', '不设主持人')}
                </option>
                {members
                  .filter((member) => member.status === 'active')
                  .map((member) => (
                    <option key={member.agentId} value={member.agentId}>
                      {roomAgentName(agentsById, member.agentId)}
                    </option>
                  ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {translate(
                  'agentStudio.roomV2.moderatorDescription',
                  '讨论结束后，主持人整理决策纪要：结论、分歧、工作项和负责部门，由你批准。'
                )}
              </p>
            </div>
          ) : null}
          {room?.status === 'active' ? (
            <RoomAgentGrantControls
              roomId={room.id}
              members={members}
              agents={agents}
              disabled={busy}
            />
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            onClick={() => void save().catch(() => undefined)}
            disabled={!title.trim() || busy}
          >
            {busy
              ? translate('agentStudio.roomV2.saving', '保存中…')
              : translate('agentStudio.roomV2.save', '保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
