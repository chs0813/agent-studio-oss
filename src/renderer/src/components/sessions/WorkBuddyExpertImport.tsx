import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { i18n } from '@/i18n/i18n'
import { roleLibraryCopy as copy } from '@/i18n/role-library-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { CustomRoleTemplateWrite } from '../../../../shared/role-library'
import {
  workBuddyExpertRoleContent,
  workBuddyExpertText,
  type WorkBuddyExpert
} from '../../../../shared/workbuddy-expert'

/** The custom role name an imported expert gets; importing it again updates that role. */
export function expertRoleName(expert: WorkBuddyExpert): string {
  return `WorkBuddy · ${expert.team} · ${expert.name}`.slice(0, 80)
}

/**
 * Pick WorkBuddy experts to copy into the role library as custom roles, a team at a time or one
 * by one. Each becomes an ordinary custom role any system can use; WorkBuddy is never changed.
 */
export function WorkBuddyExpertImport({
  snapshot,
  onSave,
  onDone
}: {
  snapshot: ManagedAgentDirectorySnapshot
  onSave: (write: CustomRoleTemplateWrite) => Promise<ManagedAgentDirectorySnapshot>
  onDone: () => void
}): React.JSX.Element {
  const [experts, setExperts] = useState<WorkBuddyExpert[] | null>(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const read = window.api.managedAgents?.workbuddyExperts
    ;(read ? read() : Promise.resolve([])).then(
      (next) => active && setExperts(next),
      () => active && setExperts([])
    )
    return () => {
      active = false
    }
  }, [])

  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const teams = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const shown = (experts ?? []).filter((expert) => {
      const text = workBuddyExpertText(expert, language)
      return `${expert.team} ${expert.name} ${text.name} ${text.description}`
        .toLowerCase()
        .includes(needle)
    })
    return [...new Set(shown.map((expert) => expert.team))].map((team) => ({
      team,
      members: shown.filter((expert) => expert.team === team)
    }))
  }, [experts, query, language])

  const toggle = (keys: readonly string[], on: boolean) => {
    const next = new Set(picked)
    for (const key of keys) {
      if (on) {
        next.add(key)
      } else {
        next.delete(key)
      }
    }
    setPicked(next)
  }

  const importPicked = async () => {
    setBusy(true)
    setError('')
    try {
      let revision = snapshot.revision
      let roles = snapshot.roleTemplates ?? []
      for (const expert of (experts ?? []).filter((entry) => picked.has(entry.key))) {
        const name = expertRoleName(expert)
        const existing = roles.find((role) => role.name === name)
        const next = await onSave({
          ...(existing ? { id: existing.id } : {}),
          name,
          content: workBuddyExpertRoleContent(expert),
          expectedRevision: revision
        })
        revision = next.revision
        roles = next.roleTemplates ?? []
      }
      onDone()
    } catch {
      setError(copy('importFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-w-0 content-start gap-3" data-workbuddy-import>
      <h3 className="font-medium">{copy('importHeading')}</h3>
      <p className="text-xs text-muted-foreground">{copy('importIntro')}</p>
      <Input
        aria-label={copy('importSearch')}
        placeholder={copy('importSearch')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {experts === null ? <p className="text-sm text-muted-foreground">…</p> : null}
      {experts?.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy('importEmpty')}</p>
      ) : null}
      <div className="scrollbar-sleek grid max-h-[50vh] gap-3 overflow-y-auto">
        {teams.map(({ team, members }) => {
          const keys = members.map((expert) => expert.key)
          const teamDescription = members[0]
            ? workBuddyExpertText(members[0], language).teamDescription
            : ''
          const all = keys.every((key) => picked.has(key))
          return (
            <fieldset key={team} className="grid gap-1 rounded-md border border-border p-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={all}
                  onChange={(event) => toggle(keys, event.target.checked)}
                />
                {team}
                <span className="text-xs font-normal text-muted-foreground">
                  {copy('importTeam', { count: members.length })}
                </span>
              </label>
              {teamDescription ? (
                <p className="line-clamp-2 pl-5 text-xs text-muted-foreground">{teamDescription}</p>
              ) : null}
              {members.map((expert) => {
                const text = workBuddyExpertText(expert, language)
                return (
                  <label key={expert.key} className="flex min-w-0 items-start gap-2 pl-5 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={picked.has(expert.key)}
                      onChange={(event) => toggle([expert.key], event.target.checked)}
                    />
                    <span className="min-w-0">
                      <span className="block truncate">{text.name}</span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {text.description}
                      </span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
          )
        })}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={busy || picked.size === 0}
          data-workbuddy-import-confirm
          onClick={() => void importPicked()}
        >
          {copy('importConfirm', { count: picked.size })}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          {copy('cancel')}
        </Button>
      </div>
    </div>
  )
}
