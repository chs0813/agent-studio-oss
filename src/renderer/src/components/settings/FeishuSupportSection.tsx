import { useEffect, useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import type {
  FeishuSupportBotStatus,
  FeishuSupportStatus
} from '../../../../shared/feishu-support-types'

const t = (key: string, fallback: string) => translate(`agentStudio.feishuSupport.${key}`, fallback)

const connectionLabel: Record<FeishuSupportBotStatus['connection'], string> = {
  disabled: 'Off',
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  failed: 'Failed'
}

type Draft = {
  agentId: string
  appId: string
  appSecret: string
  enabled: boolean
}
const emptyDraft: Draft = {
  agentId: '',
  appId: '',
  appSecret: '',
  enabled: true
}

/** One Feishu self-built app bot per project manager, for customer support groups. */
export function FeishuSupportSection(): React.JSX.Element {
  const [status, setStatus] = useState<FeishuSupportStatus | null>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    const remove = window.api.feishuSupport.onChanged((next) => active && setStatus(next))
    void window.api.feishuSupport.status().then((next) => active && setStatus(next))
    return () => {
      active = false
      remove()
    }
  }, [])

  const run = (action: () => Promise<FeishuSupportStatus>, after?: () => void): void => {
    setBusy(true)
    setError(null)
    void action()
      .then((next) => {
        setStatus(next)
        after?.()
      })
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      )
      .finally(() => setBusy(false))
  }

  const save = (): void =>
    run(
      () => window.api.feishuSupport.save(draft),
      () => {
        setDraft(emptyDraft)
        setEditing(false)
      }
    )

  const canSave =
    !busy &&
    !!draft.agentId &&
    /^cli_\w+$/.test(draft.appId.trim()) &&
    (editing || !!draft.appSecret)

  return (
    <section id="accounts-feishu-support" className="space-y-4 scroll-mt-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <MessagesSquare className="size-4" />
          {t('title', 'Feishu support groups')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t(
            'description',
            'Give a project manager its own Feishu self-built app bot. Customers @ the bot in a group; the message enters that Agent’s private chat and its reply goes back to the group. Uses Feishu’s long connection, so no public URL is needed.'
          )}
        </p>
      </div>
      {status && !status.available ? (
        <p className="text-xs text-destructive">
          {t('unavailable', 'Unavailable: Studio organization or OS encryption is not ready.')}
        </p>
      ) : null}
      {status?.bots.map((bot) => (
        <div
          key={bot.appId}
          className="flex items-start gap-3 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate font-medium">
              {bot.agentName ?? bot.agentId}
              {bot.botName ? ` · ${bot.botName}` : ''}
            </p>
            <p className="truncate text-muted-foreground">{bot.appId}</p>
            <p className={cn(bot.connection === 'failed' && 'text-destructive')}>
              {t(`connection.${bot.connection}`, connectionLabel[bot.connection])}
              {bot.error ? ` — ${bot.error}` : ''}
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => {
              setDraft({
                agentId: bot.agentId,
                appId: bot.appId,
                appSecret: '',
                enabled: bot.enabled
              })
              setEditing(true)
            }}
          >
            {t('edit', 'Edit')}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => run(() => window.api.feishuSupport.remove(bot.appId))}
          >
            {t('remove', 'Remove')}
          </Button>
        </div>
      ))}
      <div className="space-y-2 rounded-lg border border-border/40 p-3 text-xs">
        <select
          className="h-8 w-full rounded-md border border-input bg-transparent px-2"
          value={draft.agentId}
          disabled={!status?.available}
          onChange={(event) => setDraft({ ...draft, agentId: event.target.value })}
        >
          <option value="">{t('agent', 'Project manager Agent…')}</option>
          {status?.agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
        <Input
          placeholder="App ID (cli_…)"
          value={draft.appId}
          disabled={!status?.available || editing}
          onChange={(event) => setDraft({ ...draft, appId: event.target.value })}
        />
        <Input
          type="password"
          autoComplete="off"
          placeholder={editing ? t('secretKeep', 'App Secret (leave empty to keep)') : 'App Secret'}
          value={draft.appSecret}
          disabled={!status?.available}
          onChange={(event) => setDraft({ ...draft, appSecret: event.target.value })}
        />
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
          />
          {t('enabled', 'Connected')}
        </label>
        {error ? <p className="text-destructive">{error}</p> : null}
        <div className="flex gap-2">
          <Button size="xs" disabled={!canSave} onClick={save}>
            {editing ? t('update', 'Update bot') : t('add', 'Add bot')}
          </Button>
          {editing ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setDraft(emptyDraft)
                setEditing(false)
              }}
            >
              {t('cancel', 'Cancel')}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
