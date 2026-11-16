import { useState } from 'react'
import { translate } from '@/i18n/i18n'
import type { StudioExternalTaskSnapshot } from '../../../../shared/studio-external-task-ticket'
import type { StudioExternalWritebackIntent } from '../../../../shared/studio-external-task-writeback'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Label } from '../ui/label'
import { Textarea } from '../ui/textarea'
import { Input } from '../ui/input'
import { Button } from '../ui/button'
export function ExternalTaskWritebackForm({
  source,
  disabled,
  onRequest
}: {
  source: StudioExternalTaskSnapshot
  disabled: boolean
  onRequest: (action: StudioExternalWritebackIntent) => void
}): React.JSX.Element {
  const [kind, setKind] = useState<'comment' | 'set_state'>('comment')
  const [summary, setSummary] = useState('')
  const [pullRequestId, setPullRequestId] = useState('')
  const [stateId, setStateId] = useState('')
  const states =
    source.stateOptions?.filter((state) => state.resultStateId !== source.stateId) ?? []
  const links =
    source.source.context.provider === 'github' || source.source.context.provider === 'gitlab'
  const valid =
    kind === 'comment'
      ? Boolean(summary.trim()) && (!pullRequestId || /^[1-9][0-9]*$/.test(pullRequestId))
      : states.some((state) => state.id === stateId)
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.externalTasks.approvalOnly',
          'This sends a request to the original approval queue. Approval alone does not prove publication.'
        )}
      </p>
      <Select
        value={kind}
        onValueChange={(value) => setKind(value === 'set_state' ? 'set_state' : 'comment')}
      >
        <SelectTrigger
          aria-label={translate('agentStudio.externalTasks.action', 'External action')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="comment">
            {translate('agentStudio.externalTasks.comment', 'Publish delivery summary / PR link')}
          </SelectItem>
          <SelectItem value="set_state" disabled={!states.length}>
            {translate('agentStudio.externalTasks.changeState', 'Request external state change')}
          </SelectItem>
        </SelectContent>
      </Select>
      {kind === 'comment' ? (
        <>
          <Label htmlFor="external-writeback-summary">
            {translate('agentStudio.externalTasks.summary', 'Delivery summary')}
          </Label>
          <Textarea
            id="external-writeback-summary"
            maxLength={20000}
            value={summary}
            onChange={(event) => setSummary(event.currentTarget.value)}
          />
          {links ? (
            <>
              <Label htmlFor="external-writeback-pr">
                {translate('agentStudio.externalTasks.pr', 'Related PR / MR number (optional)')}
              </Label>
              <Input
                id="external-writeback-pr"
                inputMode="numeric"
                value={pullRequestId}
                maxLength={240}
                onChange={(event) => setPullRequestId(event.currentTarget.value)}
              />
            </>
          ) : null}
        </>
      ) : (
        <Select value={stateId} onValueChange={setStateId}>
          <SelectTrigger
            aria-label={translate(
              'agentStudio.externalTasks.stateTarget',
              'Original provider transition'
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {states.map((state) => (
              <SelectItem key={state.id} value={state.id}>
                {state.name} · {state.resultStateId}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Button
        size="sm"
        disabled={disabled || !valid}
        onClick={() =>
          onRequest(
            kind === 'comment'
              ? {
                  kind: 'comment',
                  summary: summary.trim(),
                  ...(pullRequestId ? { pullRequestId } : {})
                }
              : { kind: 'set_state', stateId }
          )
        }
      >
        {translate('agentStudio.externalTasks.request', 'Request original approval')}
      </Button>
    </div>
  )
}
