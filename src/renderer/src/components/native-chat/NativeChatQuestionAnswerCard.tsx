import { useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'
import type { NativeSessionApproval } from '../../../../shared/native-session-controls'
import {
  encodeInboxAnswer,
  inboxChoiceIndex,
  INBOX_ANSWER_TEXT_MAX
} from '../../../../shared/native-session-inbox-answer'

/**
 * An Agent question that takes several choices or the user's own words. Single-choice
 * questions keep the one-click approval card; this one collects the answer, then sends
 * it as one composed option.
 */
export function NativeChatQuestionAnswerCard({
  approval,
  onChoose
}: {
  approval: NativeSessionApproval & { answerForm: NonNullable<NativeSessionApproval['answerForm']> }
  onChoose: (optionId: string) => void
}): React.JSX.Element {
  const form = approval.answerForm
  const [picked, setPicked] = useState<number[]>([])
  const [text, setText] = useState('')
  const choices = approval.options.flatMap((option) => {
    const index = inboxChoiceIndex(option.id)
    return index === null ? [] : [{ index, label: option.label }]
  })
  const others = approval.options.filter((option) => inboxChoiceIndex(option.id) === null)
  const toggle = (index: number) =>
    setPicked((current) =>
      form.multiSelect
        ? current.includes(index)
          ? current.filter((entry) => entry !== index)
          : [...current, index].sort((left, right) => left - right)
        : current[0] === index
          ? []
          : [index]
    )
  const canSend = picked.length > 0 || (form.freeText === true && text.trim().length > 0)
  return (
    <div
      className="mx-auto flex w-full max-w-4xl flex-col gap-2 rounded-lg border border-input bg-card px-4 py-3 shadow-xs"
      data-native-chat-question-form
    >
      <div className="flex items-start gap-2">
        <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{approval.title}</p>
          {approval.detail ? (
            <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">
              {approval.detail}
            </p>
          ) : null}
          {form.multiSelect ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {translate('nativeApprovals.question.multiSelect', 'Choose one or more.')}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {choices.map((choice) => (
          <label key={choice.index} className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={picked.includes(choice.index)}
              onCheckedChange={() => toggle(choice.index)}
            />
            <span className="min-w-0 break-words">{choice.label}</span>
          </label>
        ))}
      </div>
      {form.freeText ? (
        <Textarea
          value={text}
          maxLength={INBOX_ANSWER_TEXT_MAX}
          rows={2}
          placeholder={translate(
            'nativeApprovals.question.otherPlaceholder',
            'Or type your own answer'
          )}
          onChange={(event) => setText(event.target.value)}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!canSend}
          onClick={() =>
            onChoose(encodeInboxAnswer({ choices: picked, ...(text.trim() ? { text } : {}) }))
          }
        >
          {translate('nativeApprovals.question.send', 'Send answer')}
        </Button>
        {others.map((option) => (
          <Button key={option.id} size="sm" variant="outline" onClick={() => onChoose(option.id)}>
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  )
}
