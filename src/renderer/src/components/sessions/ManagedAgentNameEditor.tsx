import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'
import { updateManagedAgentInstance } from './managed-agent-registry'

/** The directory and chat tree share the original durable naming owner. */
export function ManagedAgentNameEditor({
  instance,
  saveName,
  onSaved
}: {
  instance: Pick<ManagedAgentInstance, 'id' | 'displayName'>
  saveName?: (name: string) => Promise<void>
  onSaved?: () => void
}) {
  const fieldId = useId()
  const [name, setName] = useState(instance.displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (saving || !name.trim()) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await (saveName
        ? saveName(name.trim())
        : updateManagedAgentInstance(instance.id, { displayName: name.trim() }))
      toast.success(copy('directorySaved'))
      onSaved?.()
    } catch (failure) {
      setError(managedAgentRegistryFailure(failure))
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={fieldId}>{copy('directoryName')}</Label>
        <p id={`${fieldId}-help`} className="text-xs text-muted-foreground">
          {copy('directoryNameHelp')}
        </p>
      </div>
      <Input
        id={fieldId}
        value={name}
        maxLength={80}
        disabled={saving}
        aria-invalid={error !== null}
        aria-describedby={`${fieldId}-help ${fieldId}-error`}
        onChange={(event) => {
          setName(event.target.value)
          setError(null)
        }}
      />
      <p
        id={`${fieldId}-error`}
        role={error ? 'alert' : undefined}
        className="min-h-4 text-xs text-destructive"
      >
        {error}
      </p>
      <Button
        type="submit"
        disabled={saving || !name.trim() || name.trim() === instance.displayName}
      >
        {copy(saving ? 'directorySaving' : 'directorySave')}
      </Button>
    </form>
  )
}
