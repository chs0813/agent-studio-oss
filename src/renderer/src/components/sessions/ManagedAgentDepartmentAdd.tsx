import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { departmentCopy as copy, departmentFailure } from '@/i18n/studio-department-copy'

/**
 * Add a department from its preset by name: a manager post, or the think tank's three seats,
 * with suggested roles. The organization's root is created when there is none yet.
 */
export function ManagedAgentDepartmentAdd({
  disabled,
  onAdded
}: {
  disabled: boolean
  onAdded: () => Promise<unknown>
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const add = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.roomV2.createDepartment({ name: name.trim() })
      setName('')
      await onAdded()
    } catch (cause) {
      setError(departmentFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="grid gap-2 border-t border-border pt-4" data-department-add>
      <h3 className="text-sm font-semibold text-foreground">{copy('addHeading')}</h3>
      <p className="text-xs">{copy('addHint')}</p>
      <div className="flex gap-2">
        <Input
          aria-label={copy('addName')}
          placeholder={copy('addName')}
          value={name}
          maxLength={80}
          disabled={disabled || busy}
          onChange={(event) => setName(event.target.value)}
        />
        <Button size="sm" disabled={disabled || busy || !name.trim()} onClick={() => void add()}>
          {copy('add')}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
