import type { LucideIcon } from 'lucide-react'

import { AgentStateDot, type AgentDotState } from '@/components/AgentStateDot'
import { cn } from '@/lib/utils'
import { identityHue } from './room-identity-hue'

/**
 * The coloured identity square used by both the Room collection pane and the timeline.
 *
 * Why one component rather than two sets of classes: the same Room appears in the collection pane
 * and the same Agent appears in the timeline, and they must agree on colour and shape or the
 * reader has to learn two identities for one thing. `identityHue` derives the colour from the id,
 * so both call sites get the same answer without either of them owning it.
 *
 * The shape is a rounded square rather than a circle: it holds a CJK initial and a two-character
 * label far better than a circle does, and the rest of this shell is built on rounded rectangles.
 *
 * `status` is optional and absent for Rooms, which have no runtime state of their own. For an
 * Agent it is the member's *current* state, not a property of the message it sits beside — which
 * is why it hangs off the avatar rather than off a bubble, and why the same value is correct on
 * every turn that member takes.
 */
const SIZES = {
  sm: 'size-7 rounded-md text-[11px]',
  md: 'size-9 rounded-md text-[13px]'
} as const

export function RoomAvatar({
  id,
  name,
  size = 'md',
  icon: Icon,
  status,
  className
}: Readonly<{
  id: string
  /** Seeds the colour and supplies the initial shown inside the square. */
  name: string
  size?: keyof typeof SIZES
  /** Drawn instead of the initial when the name has no printable first character. */
  icon: LucideIcon
  /** Current state of the Agent this square identifies; omitted for Rooms and unknown members. */
  status?: AgentDotState
  className?: string
}>): React.JSX.Element {
  const initial = [...name.trim()][0]
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <span
        aria-hidden
        className={cn('flex items-center justify-center font-semibold text-white', SIZES[size])}
        style={{ backgroundColor: `hsl(${identityHue(id)} 52% 45%)` }}
      >
        {initial ?? <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} />}
      </span>
      {status ? (
        // Why outside the aria-hidden square: the state is the one thing here a screen reader
        // must hear, and it would be silenced along with the decorative initial.
        <span className="absolute -bottom-1 -right-1 rounded-full bg-card p-px">
          <AgentStateDot state={status} size="sm" />
        </span>
      ) : null}
    </span>
  )
}
