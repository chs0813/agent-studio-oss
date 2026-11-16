import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { translate } from '@/i18n/i18n'
import { departmentFailure } from '@/i18n/studio-department-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

/** No department, an existing one by id, or a new one by name. */
export type RoomDepartmentChoice = { unitId: string | null; name?: string } | null

const NEW = '__new__'
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

/**
 * The department a Room belongs to. A Room is its department's entry: picking one here seats the
 * Room's members in it and the org chart shows them. A department has one Room, so departments
 * that already have one are not offered. With `roomId` the choice is applied at once (settings);
 * without it the choice is handed to `onChoice` for the Room about to be created.
 */
export function RoomDepartmentField({
  roomId,
  disabled,
  onChoice
}: {
  roomId: string | null
  disabled: boolean
  onChoice?: (choice: RoomDepartmentChoice) => void
}): React.JSX.Element | null {
  const [directory, setDirectory] = useState<ManagedAgentDirectorySnapshot | null>(null)
  const [value, setValue] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void window.api?.managedAgents
      ?.getDirectory?.()
      .then((next) => active && setDirectory(next))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  if (!directory) {
    return null
  }
  const units = (directory.organizationUnits ?? []).filter((unit) => unit.kind !== 'group')
  const current = roomId ? units.find((unit) => unit.roomId === roomId) : undefined
  if (current) {
    return (
      <p className="text-sm" data-room-department={current.id}>
        {translate('agentStudio.roomV2.department', '所属部门')}：{current.name}
      </p>
    )
  }
  const free = units.filter((unit) => !unit.roomId)
  const choice = (next: string, nextName: string): RoomDepartmentChoice =>
    next === NEW
      ? nextName.trim()
        ? { unitId: null, name: nextName.trim() }
        : null
      : next
        ? { unitId: next }
        : null
  const update = (next: string, nextName: string) => {
    setValue(next)
    setName(nextName)
    onChoice?.(choice(next, nextName))
  }
  const bind = async () => {
    const picked = choice(value, name)
    if (!roomId || !picked) {
      return
    }
    setBusy(true)
    setError('')
    try {
      await window.api.roomV2.bindRoomDepartment({ roomId, ...picked })
      setDirectory(await window.api.managedAgents.getDirectory())
    } catch (cause) {
      setError(departmentFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-1.5 text-sm" data-room-department-field>
      <span className="font-medium">{translate('agentStudio.roomV2.department', '所属部门')}</span>
      <select
        aria-label={translate('agentStudio.roomV2.department', '所属部门')}
        className={selectClass}
        value={value}
        disabled={disabled || busy}
        onChange={(event) => update(event.target.value, name)}
      >
        <option value="">{translate('agentStudio.roomV2.departmentNone', '不设为部门')}</option>
        {free.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.name}
          </option>
        ))}
        <option value={NEW}>{translate('agentStudio.roomV2.departmentNew', '新建部门…')}</option>
      </select>
      {value === NEW ? (
        <Input
          aria-label={translate('agentStudio.roomV2.departmentName', '部门名称')}
          placeholder={translate('agentStudio.roomV2.departmentName', '部门名称')}
          maxLength={80}
          value={name}
          disabled={disabled || busy}
          onChange={(event) => update(value, event.target.value)}
        />
      ) : null}
      <span className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.roomV2.departmentHint',
          '群成员会进入这个部门的岗位，第一位成员担任负责人；组织架构会同步显示。'
        )}
      </span>
      {roomId ? (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={disabled || busy || !choice(value, name)}
          onClick={() => void bind()}
        >
          {translate('agentStudio.roomV2.departmentBind', '设为部门')}
        </Button>
      ) : null}
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  )
}
