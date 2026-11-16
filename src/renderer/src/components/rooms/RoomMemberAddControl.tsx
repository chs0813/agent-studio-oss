import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import {
  isManagedAgentSystem,
  type ManagedAgentSystem
} from '../../../../shared/managed-agent-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { translate } from '@/i18n/i18n'
import { ROOM_MEMBER_SYSTEMS, type RoomMemberCandidate } from './room-member-candidates'

export function RoomMemberAddControl({
  candidates,
  selected,
  onSelect,
  onAdd,
  busy,
  error
}: {
  candidates: readonly RoomMemberCandidate[]
  selected: string
  onSelect: (key: string) => void
  onAdd: () => void
  busy: boolean
  error: string | null
}): React.JSX.Element {
  const [system, setSystem] = useState<ManagedAgentSystem | 'all'>('all')
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return ROOM_MEMBER_SYSTEMS.filter((entry) => system === 'all' || system === entry)
      .map((entry) => {
        const matching = candidates.filter(
          (candidate) =>
            candidate.system === entry &&
            `${candidate.displayName} ${candidate.detail} ${candidate.discoveredSession?.cwd ?? ''}`
              .toLocaleLowerCase()
              .includes(needle)
        )
        return {
          system: entry,
          candidates: system === 'all' && !needle ? matching.slice(0, 5) : matching
        }
      })
      .filter((group) => group.candidates.length > 0)
  }, [candidates, query, system])
  const selectedVisible = groups.some((group) =>
    group.candidates.some((candidate) => candidate.key === selected)
  )

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap gap-1">
        <select
          value={system}
          onChange={(event) => {
            const next = event.target.value
            if (next === 'all' || isManagedAgentSystem(next)) {
              setSystem(next)
              onSelect('')
            }
          }}
          aria-label={translate('agentStudio.roomV2.agentSystem', '智能体系统')}
          className="h-6 rounded-md border border-input bg-background px-2 text-[11px]"
        >
          <option value="all">{translate('agentStudio.roomV2.allSystems', '全部系统')}</option>
          {ROOM_MEMBER_SYSTEMS.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
        <Input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            onSelect('')
          }}
          aria-label={translate('agentStudio.roomV2.searchAgents', '搜索智能体')}
          placeholder={translate('agentStudio.roomV2.searchAgents', '搜索智能体')}
          className="h-6 min-w-24 flex-1 text-[11px]"
        />
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <select
          value={selectedVisible ? selected : ''}
          onChange={(event) => onSelect(event.target.value)}
          aria-label={translate('agentStudio.roomV2.addMemberSelect', '选择要加入的成员')}
          className="h-6 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[11px]"
        >
          <option value="">{translate('agentStudio.roomV2.addMember', '添加成员…')}</option>
          {groups.map((group) => (
            <optgroup key={group.system} label={group.system}>
              {group.candidates.map((candidate) => (
                <option key={candidate.key} value={candidate.key} disabled={!candidate.selectable}>
                  {candidate.displayName} · {candidate.detail}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Button
          variant="outline"
          size="icon-xs"
          disabled={!selectedVisible || busy}
          onClick={onAdd}
          aria-label={translate('agentStudio.roomV2.confirmAddMember', '确认添加成员')}
        >
          <Plus />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
