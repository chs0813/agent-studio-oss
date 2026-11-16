import { useLayoutEffect, useState } from 'react'
import {
  getFloatingTerminalTriggerPositionClearOfComposer,
  type FloatingTerminalTriggerPosition
} from './floating-terminal-trigger-position'

export function useFloatingTerminalComposerClearance(
  position: FloatingTerminalTriggerPosition,
  enabled: boolean
): FloatingTerminalTriggerPosition {
  const [composers, setComposers] = useState<DOMRect[]>([])
  useLayoutEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      return
    }
    const update = (): void => {
      const next = Array.from(document.querySelectorAll('[data-native-chat-input-area]'))
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
      setComposers((current) =>
        current.length === next.length &&
        current.every((rect, index) => {
          const candidate = next[index]
          return (
            candidate !== undefined &&
            rect.left === candidate.left &&
            rect.right === candidate.right &&
            rect.top === candidate.top &&
            rect.bottom === candidate.bottom
          )
        })
          ? current
          : next
      )
    }
    const observer = new MutationObserver(update)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden']
    })
    window.addEventListener('resize', update)
    update()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [enabled])
  // Why: avoidance changes the displayed position, never the user's saved drag anchor.
  return enabled
    ? composers.reduce(getFloatingTerminalTriggerPositionClearOfComposer, position)
    : position
}
