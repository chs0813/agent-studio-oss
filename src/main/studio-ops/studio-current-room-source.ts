import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'

type Subscription = { attach: (room: RoomV2Runtime) => () => void; close: () => void }
/** Rebind only original subscriptions when a caller reads the current execution owner. */
export function studioCurrentRoomSource(readCurrent: () => RoomV2Runtime | null) {
  let current: RoomV2Runtime | null = null
  let ready = false
  const subscriptions = new Set<Subscription>()
  const read = () => {
    const next = readCurrent()
    const nextReady = next?.getStatus().ready === true
    if (next !== current || nextReady !== ready) {
      for (const subscription of subscriptions) {
        subscription.close()
      }
      current = next
      ready = nextReady
      for (const subscription of subscriptions) {
        subscription.close = current && ready ? subscription.attach(current) : () => {}
      }
    }
    return current
  }
  return {
    read,
    subscribe: (attach: Subscription['attach']) => {
      read()
      const subscription = { attach, close: current && ready ? attach(current) : () => {} }
      subscriptions.add(subscription)
      return () => {
        subscriptions.delete(subscription)
        subscription.close()
      }
    }
  }
}
