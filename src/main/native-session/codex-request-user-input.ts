import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionApprovals } from './native-session-approvals'
import { askInboxQuestion } from './native-session-question-inbox'

const requestUserInputParams = z.object({
  questions: z.array(
    z.object({
      id: z.string().min(1),
      header: z.string().optional(),
      question: z.string().min(1),
      isOther: z.boolean().optional(),
      isSecret: z.boolean().optional(),
      options: z
        .array(z.object({ label: z.string().min(1), description: z.string().optional() }))
        .nullish()
    })
  )
})

/** Codex's `item/tool/requestUserInput` response: question id → chosen answers. */
export type CodexUserInputAnswers = { answers: Record<string, { answers: string[] }> }

/**
 * Codex's request_user_input reaches an app-server session as a server request that
 * waits for answers. Each question with choices becomes one inbox request; a skipped
 * or secret question is left unanswered, which Codex reads as no answer rather than a
 * refusal. "Other" questions also take typed text.
 */
export async function answerCodexUserInput(
  approvals: Pick<NativeSessionApprovals, 'request'>,
  binding: NativeSessionBinding,
  params: unknown
): Promise<CodexUserInputAnswers> {
  const parsed = requestUserInputParams.safeParse(params)
  const answers: CodexUserInputAnswers['answers'] = {}
  for (const question of parsed.success ? parsed.data.questions : []) {
    const options = question.options ?? []
    // A secret answer is never routed through the inbox, where it would be shown and kept.
    if (question.isSecret || (options.length === 0 && !question.isOther)) {
      continue
    }
    const answer = await askInboxQuestion(approvals, binding, {
      question: question.question,
      ...(question.header ? { header: question.header } : {}),
      options,
      ...(question.isOther ? { freeText: true } : {})
    })
    if (answer) {
      answers[question.id] = { answers: [...answer.labels, ...(answer.text ? [answer.text] : [])] }
    }
  }
  return { answers }
}
