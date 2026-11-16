import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  decodeInboxAnswer,
  inboxChoiceIndex,
  inboxChoiceOptionId,
  type NativeSessionAnswerForm
} from '../../shared/native-session-inbox-answer'
import type { NativeSessionApprovals } from './native-session-approvals'

export type InboxQuestion = {
  question: string
  header?: string
  options: readonly { label: string; description?: string }[]
  multiSelect?: boolean
  /** The user may type an answer of their own instead of, or besides, the choices. */
  freeText?: boolean
}

/** The chosen labels, then the typed text when there is one. */
export type InboxQuestionAnswer = { labels: string[]; text?: string }

const SKIP = 'skip'

/**
 * Asks one Agent question through the approval inbox: its choices become the request's
 * options, plus Skip. A multi-select or free-text question carries an answer form, and
 * its reply is a composed answer. Resolves to null when the user skips or the request
 * is dropped. Shared by Claude's AskUserQuestion and Codex's request_user_input.
 */
export async function askInboxQuestion(
  approvals: Pick<NativeSessionApprovals, 'request'>,
  binding: NativeSessionBinding,
  question: InboxQuestion
): Promise<InboxQuestionAnswer | null> {
  const details = question.options
    .filter((option) => option.description)
    .map((option) => `${option.label}: ${option.description}`)
  const form: NativeSessionAnswerForm = {
    ...(question.multiSelect ? { multiSelect: true } : {}),
    ...(question.freeText ? { freeText: true } : {})
  }
  const options = [
    ...question.options.map((option, index) => ({
      id: inboxChoiceOptionId(index),
      label: option.label
    })),
    { id: SKIP, label: 'Skip' }
  ]
  const choice = await approvals.request(binding, {
    title: question.header ? `${question.header} · ${question.question}` : question.question,
    detail: details.join('\n'),
    options,
    ...(form.multiSelect || form.freeText ? { answerForm: form } : {})
  })
  if (!choice || choice === SKIP) {
    return null
  }
  const composed = decodeInboxAnswer(choice, form, options)
  const single = inboxChoiceIndex(choice)
  const indexes = composed?.choices ?? (single === null ? [] : [single])
  const labels = indexes.flatMap((index) => question.options[index]?.label ?? [])
  if (labels.length === 0 && !composed?.text) {
    return null
  }
  return { labels, ...(composed?.text ? { text: composed.text } : {}) }
}
