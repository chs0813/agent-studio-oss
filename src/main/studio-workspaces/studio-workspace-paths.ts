import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'

type NamedOwner = { id: string; name: string }
export type StudioWorkspaceLocation =
  | { kind: 'chief' }
  | ({ kind: 'department' | 'collaboration' | 'public' } & NamedOwner)
  | ({ kind: 'agent'; department: NamedOwner } & NamedOwner)

export function studioWorkspaceSegment(name: string, id: string, shortLength = 8): string {
  if (
    !id.trim() ||
    id.length > 160 ||
    !Number.isInteger(shortLength) ||
    shortLength < 8 ||
    shortLength > 64
  ) {
    throw new Error('studio_workspace_owner_invalid')
  }
  const raw = id.replace(/^(managed-agent-|unit-)/, '').replaceAll('-', '')
  const code = /^[a-f\d]{8,64}$/i.test(raw)
    ? raw.toLowerCase()
    : createHash('sha256').update(id).digest('hex')
  const normalized = name
    .normalize('NFC')
    .replace(/[\s·]+/g, '-')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/[ .]+$/g, '')

  let readable = Array.from(normalized, (character) =>
    character.charCodeAt(0) < 32 ? '_' : character
  )
    .slice(0, 60)
    .join('')
  if (!readable || readable === '.' || readable === '..') {
    readable = 'workspace'
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(readable)) {
    readable = `_${readable}`
  }
  const suffix = code.slice(0, shortLength)
  while (Buffer.byteLength(`${readable}-${suffix}`, 'utf8') > 255) {
    readable = Array.from(readable).slice(0, -1).join('')
  }
  return `${readable}-${suffix}`
}

/** Paths belong to the execution host; never apply local homedir or separators remotely. */
export function studioWorkspacePath(
  root: string,
  platform: 'win32' | 'posix',
  owner: StudioWorkspaceLocation,
  shortLength = 8
): string {
  const paths = platform === 'win32' ? win32 : posix
  if (!root.trim() || root.includes('\0') || !paths.isAbsolute(root)) {
    throw new Error('studio_workspace_root_invalid')
  }
  switch (owner.kind) {
    case 'public':
      return paths.join(root, '公共')
    case 'chief':
      return paths.join(root, '总管')
    case 'department':
      return paths.join(
        root,
        '部门',
        studioWorkspaceSegment(owner.name, owner.id, shortLength),
        '共享'
      )
    case 'collaboration':
      return paths.join(root, '协作', studioWorkspaceSegment(owner.name, owner.id, shortLength))
    case 'agent':
      return paths.join(
        root,
        '部门',
        studioWorkspaceSegment(owner.department.name, owner.department.id),
        '成员',
        studioWorkspaceSegment(owner.name, owner.id, shortLength)
      )
  }
}
