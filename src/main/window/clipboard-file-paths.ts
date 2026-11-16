import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Injected so each platform's format can be tested without the real OS clipboard. */
export type ClipboardFilePathDeps = {
  platform: NodeJS.Platform
  readFormat: (format: string) => string
  readBuffer: (format: string) => Buffer
}

const MAX_CLIPBOARD_FILE_PATHS = 256

function fromFileUrls(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('file://'))
    .flatMap((line) => {
      try {
        return [fileURLToPath(line)]
      } catch {
        return []
      }
    })
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function readDarwin(deps: ClipboardFilePathDeps): string[] {
  // Why: Finder puts every copied item in the NSFilenamesPboardType plist; public.file-url
  // carries only the first, so it is the fallback for apps that write just that.
  const plist = deps.readFormat('NSFilenamesPboardType')
  const fromPlist = [...plist.matchAll(/<string>([^<]*)<\/string>/g)].map((m) =>
    decodeXmlText(m[1])
  )
  return fromPlist.length > 0 ? fromPlist : fromFileUrls(deps.readFormat('public.file-url'))
}

function readWindows(deps: ClipboardFilePathDeps): string[] {
  // Why: FileNameW is a NUL-terminated UTF-16 path of the first copied item.
  const raw = deps.readBuffer('FileNameW')
  if (raw.byteLength < 2) {
    return []
  }
  const text = raw.toString('utf16le')
  const end = text.indexOf('\u0000')
  const path = (end !== -1 ? text.slice(0, end) : text).trim()
  return path ? [path] : []
}

function readLinux(deps: ClipboardFilePathDeps): string[] {
  const uriList = fromFileUrls(deps.readFormat('text/uri-list'))
  return uriList.length > 0
    ? uriList
    : fromFileUrls(deps.readFormat('x-special/gnome-copied-files'))
}

/**
 * Local files a file manager (or Studio's own Copy) put on the clipboard, for pasting into a
 * folder. Never throws: an unreadable or non-file clipboard reads as no files.
 */
export function readClipboardFilePaths(deps: ClipboardFilePathDeps): string[] {
  let paths: string[]
  try {
    paths =
      deps.platform === 'darwin'
        ? readDarwin(deps)
        : deps.platform === 'win32'
          ? readWindows(deps)
          : readLinux(deps)
  } catch {
    return []
  }
  const isAbsolute = deps.platform === 'win32' ? win32.isAbsolute : posix.isAbsolute
  const absolute = paths.filter((path) => path.length > 0 && isAbsolute(path))
  return [...new Set(absolute)].slice(0, MAX_CLIPBOARD_FILE_PATHS)
}
