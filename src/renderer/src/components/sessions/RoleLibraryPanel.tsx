import { useState } from 'react'
import { WorkBuddyExpertImport } from './WorkBuddyExpertImport'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { roleLibraryCopy as copy } from '@/i18n/role-library-copy'
import { createAgentCopy } from '@/i18n/managed-agent-create-copy'
import { profileFailure } from '@/i18n/managed-agent-profile-copy'
import {
  currentRoleTemplates,
  type CustomRoleTemplateWrite,
  type RoleLibraryEntry
} from '../../../../shared/role-library'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentRolePicker, roleOptionKey } from './ManagedAgentRolePicker'

type Draft = { id?: string; name: string; content: string }

/** Agents pinned to each role, so an edit shows who it will be offered to. */
function pinnedAgents(snapshot: ManagedAgentDirectorySnapshot, roleId: string) {
  return snapshot.profiles.filter((profile) => profile.roleTemplate?.templateId === roleId)
}

/**
 * The shared role library. Built-in roles are read-only and can be copied; custom roles are edited
 * here, and each change to their text becomes a new version that Agents are offered, not forced.
 */
export function RoleLibraryPanel({
  snapshot,
  onSave
}: {
  snapshot: ManagedAgentDirectorySnapshot
  onSave: (write: CustomRoleTemplateWrite) => Promise<ManagedAgentDirectorySnapshot>
}): React.JSX.Element {
  const roles = currentRoleTemplates(snapshot.roleTemplates)
  const [selectedKey, setSelectedKey] = useState<string | null>(
    roles[0] ? roleOptionKey(roles[0]) : null
  )
  const [draft, setDraft] = useState<Draft | null>(null)
  const [importing, setImporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const selected = roles.find((entry) => roleOptionKey(entry) === selectedKey) ?? null
  const versions =
    selected?.group === 'custom'
      ? (snapshot.roleTemplates?.find((role) => role.id === selected.id)?.versions ?? [])
      : []

  const save = async () => {
    if (!draft) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const next = await onSave({ ...draft, expectedRevision: snapshot.revision })
      const saved = currentRoleTemplates(next.roleTemplates).find((entry) =>
        draft.id
          ? entry.id === draft.id
          : entry.group === 'custom' && entry.name === draft.name.trim()
      )
      setSelectedKey(saved ? roleOptionKey(saved) : null)
      setDraft(null)
    } catch (cause) {
      setError(profileFailure(cause))
    } finally {
      setSaving(false)
    }
  }

  const select = (entry: RoleLibraryEntry | null) => {
    setSelectedKey(entry ? roleOptionKey(entry) : null)
    setDraft(null)
    setImporting(false)
    setError('')
  }

  return (
    <div
      className="scrollbar-sleek flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5 md:flex-row"
      data-role-library
    >
      <section className="grid min-w-0 content-start gap-3 md:w-96 md:shrink-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{copy('heading')}</h2>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              data-role-library-import
              onClick={() => {
                setDraft(null)
                setImporting(true)
              }}
            >
              {copy('importButton')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-role-library-new
              onClick={() => {
                setImporting(false)
                setDraft({ name: '', content: '' })
              }}
            >
              {copy('newRole')}
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{copy('intro')}</p>
        <ManagedAgentRolePicker roles={roles} selected={selected} onSelect={select} />
      </section>

      <section className="grid min-w-0 flex-1 content-start gap-3 rounded-md border border-border p-4">
        {importing ? (
          <WorkBuddyExpertImport
            snapshot={snapshot}
            onSave={onSave}
            onDone={() => setImporting(false)}
          />
        ) : draft ? (
          <>
            <h3 className="font-medium">{draft.id ? copy('editRole') : copy('newRole')}</h3>
            <label className="grid gap-1.5 text-sm">
              <span>{copy('name')}</span>
              <Input
                data-role-library-name
                value={draft.name}
                maxLength={80}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>{copy('content')}</span>
              <Textarea
                data-role-library-content
                value={draft.content}
                rows={10}
                maxLength={8000}
                placeholder={copy('contentPlaceholder')}
                onChange={(event) => setDraft({ ...draft, content: event.target.value })}
              />
            </label>
            {draft.id ? (
              <p className="text-xs text-muted-foreground">{copy('versionHint')}</p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                size="sm"
                data-role-library-save
                disabled={saving || !draft.name.trim() || !draft.content.trim()}
                onClick={() => void save()}
              >
                {copy('save')}
              </Button>
              <Button size="sm" variant="outline" disabled={saving} onClick={() => setDraft(null)}>
                {copy('cancel')}
              </Button>
            </div>
          </>
        ) : selected ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-semibold">{selected.name}</h3>
              <span className="text-xs text-muted-foreground">
                {createAgentCopy(selected.group)} ·{' '}
                {createAgentCopy('version', { version: selected.version })} ·{' '}
                {copy('usedBy', { count: pinnedAgents(snapshot, selected.id).length })}
              </span>
            </div>
            <p className="whitespace-pre-line text-sm" data-role-library-content-view>
              {selected.content}
            </p>
            {selected.adaptation ? (
              <p className="text-xs text-muted-foreground">{selected.adaptation}</p>
            ) : null}
            {versions.length > 1 ? (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {copy('history', { count: versions.length })}
                </summary>
                <ol className="mt-2 grid gap-2">
                  {versions.toReversed().map((version) => (
                    <li key={version.version} className={cn('rounded border border-border p-2')}>
                      <span className="font-medium">
                        {createAgentCopy('version', { version: version.version })}
                      </span>{' '}
                      · {new Date(version.createdAt).toLocaleString()}
                      <p className="mt-1 line-clamp-3 whitespace-pre-line">{version.content}</p>
                    </li>
                  ))}
                </ol>
              </details>
            ) : null}
            <div className="flex gap-2">
              {selected.group === 'custom' ? (
                <Button
                  size="sm"
                  variant="outline"
                  data-role-library-edit
                  onClick={() =>
                    setDraft({ id: selected.id, name: selected.name, content: selected.content })
                  }
                >
                  {copy('editRole')}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  data-role-library-copy
                  onClick={() =>
                    setDraft({
                      name: `${selected.name} ${copy('copySuffix')}`,
                      content: selected.content
                    })
                  }
                >
                  {copy('copyAsCustom')}
                </Button>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{copy('select')}</p>
        )}
      </section>
    </div>
  )
}
