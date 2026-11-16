import { useEffect, useRef, useState } from 'react'
import type {
  StudioKnowledgeEntry,
  StudioKnowledgeProvider
} from '../../../../shared/studio-knowledge'
import { canonicalKnowledgeSource } from './knowledge-review-source'
export function useKnowledgeDetail(
  entry: StudioKnowledgeEntry | null,
  loader: StudioKnowledgeProvider['loadDetail']
) {
  const id = entry?.id ?? null
  const latestLoader = useRef(loader)
  const request = useRef<{ id: string; generation: number; reply: Promise<unknown> } | null>(null)
  const currentGeneration = useRef(0)
  const [source, setSource] = useState<StudioKnowledgeEntry | null>(null)
  const [failed, setFailed] = useState(false)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    latestLoader.current = loader
  }, [loader])
  useEffect(() => {
    let active = true
    setSource(null)
    setFailed(false)
    if (!id) {
      request.current = null
      return () => {
        active = false
      }
    }
    if (request.current?.id !== id || request.current.generation !== generation) {
      const selectedLoader = latestLoader.current
      request.current = {
        id,
        generation,
        reply: Promise.resolve().then(() => {
          if (!selectedLoader) {
            throw new Error('studio_knowledge_detail_unavailable')
          }
          return selectedLoader(id)
        })
      }
    }
    void request.current.reply
      .then((reply) => {
        const value = canonicalKnowledgeSource(id, reply)
        if (active && currentGeneration.current === generation) {
          setSource(value)
        }
      })
      .catch(() => {
        if (active && currentGeneration.current === generation) {
          setFailed(true)
        }
      })
    return () => {
      active = false
    }
  }, [id, generation])
  return {
    source: source?.id === id ? source : null,
    failed,
    reload: () => {
      currentGeneration.current += 1
      setSource(null)
      setFailed(false)
      setGeneration((value) => value + 1)
    }
  }
}
