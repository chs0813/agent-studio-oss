import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
  isManagedAgentSystem,
  type ManagedAgentInstance,
  type ManagedAgentSystem
} from '../../../../shared/managed-agent-types'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { RoomV2CreateRequest } from '../../../../shared/room-v2-api-types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { departmentFailure } from '@/i18n/studio-department-copy'
import { RoomModeSettings, type RoomMode } from './RoomModeSettings'
import { RoomNewAgentButton } from './RoomNewAgentButton'
import { RoomDepartmentField, type RoomDepartmentChoice } from './RoomDepartmentField'
import { createIdempotencyKey } from './use-room-v2-workspace'
import {
  registerRoomMemberCandidate,
  ROOM_MEMBER_SYSTEMS,
  roomMemberCandidates
} from './room-member-candidates'

type RoomCreateDialogProps = {
  open: boolean
  defaultMode?: RoomMode
  agents: readonly ManagedAgentInstance[]
  discovered: readonly AiVaultSession[]
  discovering: boolean
  busy: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onCreate: (request: RoomV2CreateRequest) => Promise<string | null | void>
  onCreated?: () => Promise<void>
}

export function RoomCreateDialog(props: RoomCreateDialogProps): React.JSX.Element | null {
  return props.open ? <RoomCreateDialogForm {...props} /> : null
}

function RoomCreateDialogForm({
  open,
  defaultMode = 'group',
  agents,
  discovered,
  discovering,
  busy,
  error,
  onOpenChange,
  onCreate,
  onCreated
}: RoomCreateDialogProps): React.JSX.Element {
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [confidential, setConfidential] = useState(true)
  // Why group mode with @ on: a group exists so its Agents can coordinate without relaying.
  const [mode, setMode] = useState<RoomMode>(defaultMode)
  const [memberIds, setMemberIds] = useState<Set<string>>(() => new Set())
  const [agentQuery, setAgentQuery] = useState('')
  const [systemFilter, setSystemFilter] = useState<ManagedAgentSystem | 'all'>('all')
  const [registering, setRegistering] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [createdAgents, setCreatedAgents] = useState<ManagedAgentInstance[]>([])
  const [department, setDepartment] = useState<RoomDepartmentChoice>(null)

  const candidates = useMemo(() => {
    const known = new Set(agents.map((agent) => agent.id))
    const all = [...agents, ...createdAgents.filter((agent) => !known.has(agent.id))]
    return roomMemberCandidates(all, discovered)
  }, [agents, createdAgents, discovered])
  const groupedAgents = useMemo(() => {
    const needle = agentQuery.trim().toLocaleLowerCase()
    return ROOM_MEMBER_SYSTEMS.filter((system) => systemFilter === 'all' || systemFilter === system)
      .map((system) => {
        const matching = candidates.filter(
          (agent) =>
            agent.system === system &&
            `${agent.displayName} ${agent.system} ${agent.detail} ${agent.discoveredSession?.cwd ?? ''}`
              .toLocaleLowerCase()
              .includes(needle)
        )
        return {
          system,
          count: matching.length,
          agents: systemFilter === 'all' && !needle ? matching.slice(0, 5) : matching
        }
      })
      .filter((group) => group.agents.length > 0)
  }, [candidates, agentQuery, systemFilter])

  const submit = async (): Promise<void> => {
    if (!title.trim() || memberIds.size === 0 || busy || registering) {
      return
    }
    setRegistering(true)
    setLocalError(null)
    try {
      const selected = candidates.filter((candidate) => memberIds.has(candidate.key))
      if (selected.length === 0) {
        throw new Error('请重新选择可加入的智能体')
      }
      const memberAgentIds: string[] = []
      for (const candidate of selected) {
        const id = await registerRoomMemberCandidate(candidate)
        if (!memberAgentIds.includes(id)) {
          memberAgentIds.push(id)
        }
      }
      const roomId = await onCreate({
        title: title.trim(),
        ...(goal.trim() ? { goal: goal.trim() } : {}),
        defaultPolicy: 'bounded_discussion',
        confidentiality: confidential ? 'confidential' : 'non_confidential',
        mode,
        memberAgentIds,
        idempotencyKey: createIdempotencyKey('room-create')
      })
      if (roomId && department) {
        // Why not fatal: the Room exists now; it can still be made a department from its settings.
        await window.api.roomV2
          .bindRoomDepartment({ roomId, ...department })
          .catch((cause: unknown) => toast.error(departmentFailure(cause)))
      }
      void onCreated?.().catch(() => undefined)
      onOpenChange(false)
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRegistering(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{translate('agentStudio.roomV2.createTitle', '新建协作 Room')}</DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.roomV2.createDescription',
              '选择现有智能体加入群聊。创建后可保存笔记，或选择成员发送消息并唤醒它。'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="room-v2-title">
              {translate('agentStudio.roomV2.name', 'Room 名称')}
            </Label>
            <Input
              id="room-v2-title"
              maxLength={200}
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="room-v2-goal">{translate('agentStudio.roomV2.goal', '目标')}</Label>
            <textarea
              id="room-v2-goal"
              maxLength={2_000}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              className="scrollbar-sleek min-h-20 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="room-confidential"
              checked={confidential}
              disabled={registering}
              onCheckedChange={(value) => setConfidential(value !== false)}
            />
            <Label htmlFor="room-confidential" className="text-sm leading-5">
              {translate(
                'agentStudio.roomV2.confidentialRoom',
                '保密群：涉及客户个人信息、合同报价、凭证或密钥。拿不准时保持选中。'
              )}
            </Label>
          </div>
          <RoomDepartmentField roomId={null} disabled={registering} onChoice={setDepartment} />
          <RoomModeSettings
            id="room-v2-mode"
            mode={mode}
            disabled={registering}
            onModeChange={setMode}
          />
          <fieldset className="min-w-0 space-y-2">
            <legend className="flex w-full items-center justify-between gap-2 text-sm font-medium">
              <span>
                {translate('agentStudio.roomV2.members', '成员')} · {memberIds.size}
              </span>
              <RoomNewAgentButton
                disabled={busy || registering}
                onReady={(instance) => {
                  setCreatedAgents((current) => [
                    ...current.filter((agent) => agent.id !== instance.id),
                    instance
                  ])
                  setMemberIds((current) => new Set(current).add(`managed:${instance.id}`))
                }}
              />
            </legend>
            <div className="flex min-w-0 gap-2">
              <select
                value={systemFilter}
                onChange={(event) => {
                  const next = event.target.value
                  if (next === 'all' || isManagedAgentSystem(next)) {
                    setSystemFilter(next)
                  }
                }}
                aria-label={translate('agentStudio.roomV2.agentSystem', '智能体系统')}
                className="h-9 max-w-36 shrink-0 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="all">
                  {translate('agentStudio.roomV2.allSystems', '全部系统')}
                </option>
                {ROOM_MEMBER_SYSTEMS.map((system) => (
                  <option key={system} value={system}>
                    {system}
                  </option>
                ))}
              </select>
              <Input
                value={agentQuery}
                onChange={(event) => setAgentQuery(event.target.value)}
                aria-label={translate('agentStudio.roomV2.searchAgents', '搜索智能体')}
                placeholder={translate('agentStudio.roomV2.searchAgents', '搜索智能体')}
                className="min-w-0 flex-1"
              />
            </div>
            <div className="scrollbar-sleek max-h-48 min-w-0 space-y-2 overflow-x-hidden overflow-y-auto rounded-md border p-2">
              {groupedAgents.map((group) => (
                <div key={group.system} className="min-w-0">
                  <p
                    data-room-candidate-group
                    className="px-2 py-1 text-xs font-medium text-muted-foreground"
                  >
                    {group.system} · {group.count}
                  </p>
                  {group.agents.map((agent) => (
                    <label
                      key={agent.key}
                      className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                    >
                      <Checkbox
                        checked={memberIds.has(agent.key)}
                        disabled={!agent.selectable}
                        onCheckedChange={(checked) => {
                          setMemberIds((current) => {
                            const next = new Set(current)
                            if (checked === true) {
                              next.add(agent.key)
                            } else {
                              next.delete(agent.key)
                            }
                            return next
                          })
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate">{agent.displayName}</span>
                      <span className="max-w-28 shrink-0 truncate text-[11px] text-muted-foreground">
                        {agent.detail}
                      </span>
                    </label>
                  ))}
                </div>
              ))}
              {groupedAgents.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                  {discovering
                    ? translate('agentStudio.roomV2.discoveringAgents', '正在发现本机会话…')
                    : translate('agentStudio.roomV2.noAgents', '暂无可加入的智能体')}
                </p>
              ) : null}
            </div>
            {systemFilter === 'all' && !agentQuery.trim() ? (
              <p className="text-xs text-muted-foreground">
                {translate(
                  'agentStudio.roomV2.topFiveHint',
                  '每个系统先显示前 5 条；选择系统或搜索查看更多。'
                )}
              </p>
            ) : null}
          </fieldset>
        </div>
        {localError || error ? (
          <p role="alert" className="text-xs text-destructive">
            {localError ?? error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            onClick={() => void submit().catch(() => undefined)}
            disabled={!title.trim() || memberIds.size === 0 || busy || registering}
          >
            {busy || registering
              ? translate('agentStudio.roomV2.creating', '创建中…')
              : translate('agentStudio.roomV2.create', '创建 Room')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
