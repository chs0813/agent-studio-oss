import { knowledgeSubmissionError } from './knowledge-submission-error'
import { useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type {
  StudioKnowledgeApproval,
  StudioKnowledgeEntry
} from '../../../../shared/studio-knowledge'
export function useKnowledgeSubmission(
  callback: StudioKnowledgeApproval | undefined,
  onSuccess: () => void,
  onPartialSuccess?: (appliedIds: string[]) => void
) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  async function submit(
    items: StudioKnowledgeEntry[],
    status: 'active' | 'retired',
    body?: string
  ): Promise<void> {
    if (!callback || lock.current) {
      return
    }
    lock.current = true
    setBusy(true)
    setNotice(null)
    setFailure(null)
    const appliedIds: string[] = []
    try {
      for (const item of items) {
        await callback({
          knowledgeId: item.id,
          sourceSnapshot: item,
          status,
          ...(item.source_revision ? { sourceRevision: item.source_revision } : {}),
          ...(item.review_revision ? { reviewRevision: item.review_revision } : {}),
          ...(body !== undefined ? { body } : {})
        })
        appliedIds.push(item.id)
      }
      setNotice(
        translate(
          'agentStudio.dataPages.knowledge.submitted',
          'Submitted to knowledge promotion approval'
        )
      )
      onSuccess()
    } catch (error) {
      setFailure(() => error)
      setNotice(knowledgeSubmissionError(error))
      if (appliedIds.length > 0) {
        onPartialSuccess?.(appliedIds)
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return {
    busy,
    notice,
    failure,
    submit,
    clearNotice: () => {
      setNotice(null)
      setFailure(null)
    }
  }
}
