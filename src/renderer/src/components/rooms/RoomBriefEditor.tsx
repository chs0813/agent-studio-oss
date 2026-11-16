import { useState } from 'react'
import type { RoomBrief } from '../../../../shared/room-v2-brief'
import { Label } from '@/components/ui/label'
import { translate } from '@/i18n/i18n'

export type RoomBriefEdit = { summary: string; parentId: string | null }

/** The edit keeps the version it opened, so a refresh cannot silently overwrite another revision. */
export function RoomBriefEditor({
  brief,
  disabled,
  onChange
}: {
  brief: RoomBrief | null
  disabled: boolean
  onChange: (edit: RoomBriefEdit) => void
}): React.JSX.Element {
  const [edit, setEdit] = useState<RoomBriefEdit>(() => ({
    summary: brief?.summary ?? '',
    parentId: brief?.id ?? null
  }))
  return (
    <div className="space-y-2">
      <Label htmlFor="room-brief-summary">{translate('agentStudio.roomV2.brief', '群简报')}</Label>
      <textarea
        id="room-brief-summary"
        value={edit.summary}
        disabled={disabled}
        className="min-h-24 w-full rounded-md border border-input bg-transparent p-2 text-sm"
        onChange={(event) => {
          const next = { ...edit, summary: event.target.value }
          setEdit(next)
          onChange(next)
        }}
      />
    </div>
  )
}
