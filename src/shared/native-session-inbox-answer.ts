import { z } from 'zod'

/** How an inbox question may be answered beyond picking one of its options. */
export type NativeSessionAnswerForm = { multiSelect?: boolean; freeText?: boolean }

/** A composed answer: picked option indexes and/or the user's own text. */
export type NativeSessionInboxAnswer = { choices: number[]; text?: string }

const ANSWER_PREFIX = 'answer-json:'
const CHOICE_PREFIX = 'answer:'
export const INBOX_ANSWER_TEXT_MAX = 4000

const composedAnswer = z.object({
  choices: z.array(z.number().int().nonnegative()),
  text: z.string().optional()
})

/** Inbox option id for a question's choice; the composed answer refers to these by index. */
export function inboxChoiceOptionId(index: number): string {
  return `${CHOICE_PREFIX}${index}`
}

/** The choice index an inbox option id names, or null for any other option. */
export function inboxChoiceIndex(optionId: string): number | null {
  if (!optionId.startsWith(CHOICE_PREFIX)) {
    return null
  }
  const index = Number(optionId.slice(CHOICE_PREFIX.length))
  return Number.isInteger(index) ? index : null
}

/**
 * Packs a composed answer into the one option id an approval response carries, so a
 * multi-select or typed answer travels the same response path as a single choice.
 */
export function encodeInboxAnswer(answer: NativeSessionInboxAnswer): string {
  const text = answer.text?.trim()
  return `${ANSWER_PREFIX}${JSON.stringify({ choices: answer.choices, ...(text ? { text } : {}) })}`
}

/**
 * Reads a composed answer back, accepting only what the question allows: choices that
 * exist, one choice unless multi-select, text only when free text is offered, and at
 * least one of them.
 */
export function decodeInboxAnswer(
  optionId: string,
  form: NativeSessionAnswerForm,
  options: readonly { id: string }[]
): NativeSessionInboxAnswer | null {
  if (!optionId.startsWith(ANSWER_PREFIX)) {
    return null
  }
  let value: unknown
  try {
    value = JSON.parse(optionId.slice(ANSWER_PREFIX.length))
  } catch {
    return null
  }
  const parsed = composedAnswer.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const { choices, text } = parsed.data
  const valid = choices.every(
    (index, position) =>
      options.some((option) => option.id === inboxChoiceOptionId(index)) &&
      choices.indexOf(index) === position
  )
  const typed = text?.trim() ?? ''
  if (
    !valid ||
    (!form.multiSelect && choices.length > 1) ||
    (typed && !form.freeText) ||
    typed.length > INBOX_ANSWER_TEXT_MAX ||
    (choices.length === 0 && !typed)
  ) {
    return null
  }
  return { choices, ...(typed ? { text: typed } : {}) }
}
