import { extname } from 'node:path'
import type { EaselOutputDirectoryEntry } from '../../shared/media/easel-output-directory'

const fileKinds = [
  ['image', ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']],
  ['video', ['.mp4', '.mov', '.webm', '.m4v']],
  ['audio', ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']],
  [
    'text',
    [
      '.txt',
      '.md',
      '.json',
      '.csv',
      '.log',
      '.py',
      '.js',
      '.ts',
      '.html',
      '.htm',
      '.css',
      '.xml',
      '.yaml',
      '.yml',
      '.srt',
      '.vtt'
    ]
  ]
] as const

export async function readEaselOutputCatalogue(input: {
  path: string
  readDirectory: (path: string) => Promise<EaselOutputDirectoryEntry[]>
  statFile: (path: string) => Promise<{ size: number; isDirectory: boolean; mtime: number }>
}): Promise<EaselOutputDirectoryEntry[]> {
  const readChildren = async (path: string): Promise<EaselOutputDirectoryEntry[]> => {
    const result: EaselOutputDirectoryEntry[] = []
    const entries = await input.readDirectory(path)
    for (const entry of entries) {
      const childPath = `${path}/${entry.name}`
      const info = await input.statFile(childPath)
      // Directory links may cycle; keep the existing catalogue's real-directory boundary.
      if (entry.isSymlink && info.isDirectory) {
        continue
      }
      if (info.isDirectory) {
        const children = await readChildren(childPath)
        result.push({
          ...entry,
          path: childPath,
          type: 'dir',
          isDirectory: true,
          children,
          mtime: children.length
            ? children.reduce((latest, child) => Math.max(latest, child.mtime ?? 0), -Infinity)
            : Math.floor(info.mtime / 1000),
          fileCount: children.reduce((count, child) => count + (child.fileCount ?? 1), 0)
        })
      } else {
        const extension = extname(entry.name).toLowerCase()
        const kind =
          fileKinds.find(([, extensions]) =>
            extensions.some((value) => value === extension)
          )?.[0] ?? 'binary'
        result.push({
          ...entry,
          path: childPath,
          type: 'file',
          isDirectory: false,
          kind,
          mtime: Math.floor(info.mtime / 1000),
          size: info.size
        })
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name))
  }
  const entries = await readChildren(input.path)
  return entries.sort(
    (a, b) =>
      Number(b.isDirectory) - Number(a.isDirectory) ||
      (b.mtime ?? 0) - (a.mtime ?? 0) ||
      a.name.localeCompare(b.name)
  )
}
