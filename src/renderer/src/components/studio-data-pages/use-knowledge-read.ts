import { studioKnowledgeUnavailableReply } from '../../../../shared/studio-knowledge'
import { useEffect, useState } from 'react'
import type { StudioKnowledgeRead, StudioKnowledgeReply } from '../../../../shared/studio-knowledge'
const readNativeKnowledge = (request: StudioKnowledgeRead) =>
  window.api.studioKnowledge.read(request)
export function useKnowledgeRead(request: StudioKnowledgeRead, reader = readNativeKnowledge) {
  const [result, setResult] = useState<StudioKnowledgeReply | null>(null)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    setResult(null)
    reader(request)
      .then((value) => {
        if (active) {
          setResult(value)
        }
      })
      .catch(() => {
        if (active) {
          setResult(studioKnowledgeUnavailableReply)
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [request, reader, revision])
  return { result, loading, reload: () => setRevision((value) => value + 1) }
}
