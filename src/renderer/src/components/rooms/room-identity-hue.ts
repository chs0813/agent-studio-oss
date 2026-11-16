/**
 * A stable hue for anything that needs a colour but has no stored one.
 *
 * Used for both Room avatars in the collection pane and Agent avatars in the timeline, which is
 * why it takes an opaque id rather than a room: the two callers ask the same question — "give me
 * a colour that belongs to this thing and never moves" — and answering it twice would let the
 * same Agent render differently in two places.
 *
 * Why derived rather than stored: a colour should not change when something is renamed,
 * duplicated, or re-opened, and a stored colour would be one more field to migrate. The hue is
 * spread over the full circle so a handful of rooms or members do not all land on the same blue.
 */
export function identityHue(id: string): number {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) % 360
  }
  return hash
}
