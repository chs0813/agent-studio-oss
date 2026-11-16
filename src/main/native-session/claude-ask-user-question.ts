import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionApprovals } from './native-session-approvals'
import { askInboxQuestion } from './native-session-question-inbox'

const askInput = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        header: z.string().optional(),
        options: z
          .array(z.object({ label: z.string().min(1), description: z.string().optional() }))
          .min(1),
        multiSelect: z.boolean().optional()
      })
    )
    .min(1)
})

/**
 * Claude's AskUserQuestion reaches a headless session as a tool-permission request.
 * Allowing it bare gives Claude no answer, so each question becomes one inbox
 * request whose options are the question's choices; the answers go back in the
 * tool input, the way the CLI's own picker returns them. Returns null when the
 * user skips a question or the input is not a question list, so the caller denies.
 */
export async function askClaudeUserQuestions(
  approvals: Pick<NativeSessionApprovals, 'request'>,
  binding: NativeSessionBinding,
  input: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
  const parsed = askInput.safeParse(input)
  if (!parsed.success) {
    return null
  }
  const answers: Record<string, string> = {}
  for (const question of parsed.data.questions) {
    // The CLI's own picker always offers "Other" for a typed answer, so the inbox does too.
    const answer = await askInboxQuestion(approvals, binding, { ...question, freeText: true })
    if (!answer) {
      return null
    }
    // The CLI joins several picks, and a typed answer, with ", ".
    answers[question.question] = [...answer.labels, ...(answer.text ? [answer.text] : [])].join(
      ', '
    )
  }
  return { ...input, answers }
}
