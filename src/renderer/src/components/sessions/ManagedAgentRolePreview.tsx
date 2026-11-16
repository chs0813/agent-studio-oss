import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { RoleLibraryEntry } from '../../../../shared/role-library'

/**
 * What the chosen role asks of the Agent, the Agent's own notes on top of it, and, when the role
 * has moved on, an offer to update that the user decides on.
 */
export function ManagedAgentRolePreview({
  role,
  update,
  onUpdate,
  customization,
  onCustomization,
  disabled
}: {
  role: RoleLibraryEntry | null
  update?: RoleLibraryEntry | null
  onUpdate?: (entry: RoleLibraryEntry) => void
  customization: string
  onCustomization: (value: string) => void
  disabled?: boolean
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="grid content-start gap-3 text-sm" data-agent-role-preview>
      {update && onUpdate ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
          data-agent-role-update
        >
          <span className="flex-1">
            {copy('update', {
              name: update.name,
              version: copy('version', { version: update.version })
            })}
          </span>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => onUpdate(update)}>
            {copy('updateAction')}
          </Button>
        </div>
      ) : null}
      {role ? (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{role.name}</span>
            <span className="text-xs text-muted-foreground">
              {copy('version', { version: role.version })}
            </span>
          </div>
          <p
            className={expanded ? 'whitespace-pre-line' : 'line-clamp-4'}
            data-agent-role-template-content
          >
            {role.content}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => setExpanded((value) => !value)}
            >
              {copy(expanded ? 'showLess' : 'showAll')}
            </button>
            {role.source ? (
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">
                  {copy('source')}: {new URL(role.source.url).pathname.split('/')[2]} ·{' '}
                  {role.source.license}
                </summary>
                <a
                  className="break-all underline"
                  href={role.source.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {role.source.path}
                </a>
                {role.adaptation ? <p className="mt-1">{role.adaptation}</p> : null}
                <pre className="mt-1 whitespace-pre-wrap break-words">{role.source.notice}</pre>
              </details>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">{copy('pickRole')}</p>
      )}
      <label className="grid gap-1.5">
        <span className="font-medium">{copy('customization')}</span>
        <Textarea
          data-agent-template-customization
          value={customization}
          maxLength={8000}
          rows={4}
          disabled={disabled || !role}
          placeholder={copy('customizationPlaceholder')}
          onChange={(event) => onCustomization(event.target.value)}
        />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">{copy('guidance')}</p>
    </div>
  )
}
