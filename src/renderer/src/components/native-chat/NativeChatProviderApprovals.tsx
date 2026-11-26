import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { NativeSessionApproval } from '../../../../shared/native-session-controls'
import { NativeChatApprovalCard } from './NativeChatApprovalCard'
import { NativeChatQuestionAnswerCard } from './NativeChatQuestionAnswerCard'
import { useNativeApprovalsOnScreen } from './native-approvals-on-screen'

export function NativeChatProviderApprovals({
  approvals,
  respond,
  acknowledge,
  variant = 'inline'
}: {
  approvals: NativeSessionApproval[]
  variant?: 'inline' | 'embedded'
  acknowledge?: (id: string) => Promise<void>
  respond: (id: string, option: string) => Promise<void>
}): React.JSX.Element {
  const received = useRef(new Set<string>())
  useNativeApprovalsOnScreen(
    approvals.map((approval) => approval.id),
    variant === 'inline'
  )
  useEffect(() => {
    for (const approval of approvals) {
      if (received.current.has(approval.id)) {
        continue
      }
      received.current.add(approval.id)
      void acknowledge?.(approval.id).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
    }
  }, [approvals, acknowledge])
  const [pending, setPending] = useState<string | null>(null)
  const choose = (id: string) => (option: string) => {
    if (pending === id) {
      return
    }
    setPending(id)
    void respond(id, option)
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
      .finally(() => setPending(null))
  }
  return (
    <>
      {approvals.map((approval) => (
        <fieldset
          key={approval.id}
          disabled={pending === approval.id}
          className="min-w-0 border-0 p-0"
        >
          {approval.answerForm ? (
            <NativeChatQuestionAnswerCard
              approval={{ ...approval, answerForm: approval.answerForm }}
              onChoose={choose(approval.id)}
            />
          ) : (
            <NativeChatApprovalCard
              approval={{
                title: approval.title,
                detail: approval.detail ?? '',
                options: approval.options.map((option) => ({
                  label: option.label,
                  send: option.id
                }))
              }}
              onChoose={choose(approval.id)}
              variant={variant}
            />
          )}
        </fieldset>
      ))}
    </>
  )
}
