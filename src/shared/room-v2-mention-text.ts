/** A member that may be addressed by `@name` in Room text. */
export type RoomMentionCandidate = { agentId: string; name: string }

/** A name ends a mention unless a Latin word continues it (`@Ann` is not `@Anna`); Chinese
 *  text often follows a name with no space, so any other character ends it. */
const MENTION_END = /^(?![A-Za-z0-9_])/

/** Studio names members `title · system`; either part alone may address them. */
const NAME_PARTS = /\s*[·•｜|]\s*/

/**
 * The members a Room message addresses with `@name`, in order of first mention. Names must be
 * unique among the candidates (an ambiguous name addresses nobody); the longest name wins when
 * one is a prefix of another, and `@` inside a word or a code span is not an address. A part of
 * a `title · system` name addresses its member when no other member's name or part is the same.
 */
export function resolveRoomMentions(
  text: string,
  candidates: readonly RoomMentionCandidate[]
): string[] {
  const fullCounts = new Map<string, number>()
  const partCounts = new Map<string, number>()
  const entries = candidates.map((candidate) => {
    const name = candidate.name.trim()
    const parts = name.split(NAME_PARTS).filter((part) => part && part !== name)
    fullCounts.set(name.toLowerCase(), (fullCounts.get(name.toLowerCase()) ?? 0) + 1)
    for (const part of new Set(parts.map((entry) => entry.toLowerCase()))) {
      partCounts.set(part, (partCounts.get(part) ?? 0) + 1)
    }
    return { agentId: candidate.agentId, name, parts }
  })
  const names = entries
    .flatMap((entry) => [
      ...(entry.name && fullCounts.get(entry.name.toLowerCase()) === 1
        ? [{ agentId: entry.agentId, name: entry.name }]
        : []),
      ...entry.parts
        .filter(
          (part) => partCounts.get(part.toLowerCase()) === 1 && !fullCounts.has(part.toLowerCase())
        )
        .map((part) => ({ agentId: entry.agentId, name: part }))
    ])
    .sort((a, b) => b.name.length - a.name.length)
  const prose = text.replace(/```[\s\S]*?```|`[^`\n]*`/g, (span) => ' '.repeat(span.length))
  const found: string[] = []
  for (let index = prose.indexOf('@'); index !== -1; index = prose.indexOf('@', index + 1)) {
    if (index > 0 && /[\p{L}\p{N}_]/u.test(prose[index - 1]!)) {
      continue
    }
    const rest = prose.slice(index + 1)
    const match = names.find(
      (candidate) =>
        rest.slice(0, candidate.name.length).toLowerCase() === candidate.name.toLowerCase() &&
        MENTION_END.test(rest.slice(candidate.name.length))
    )
    if (match && !found.includes(match.agentId)) {
      found.push(match.agentId)
    }
  }
  return found
}

/** A member's whole reply saying it received the message and has nothing to add. */
export function isRoomPassReply(body: string | null | undefined): boolean {
  return /^\s*[(（]\s*pass\s*[)）]\s*$/i.test(body ?? '')
}
