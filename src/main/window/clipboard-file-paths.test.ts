import { describe, expect, it } from 'vitest'
import { readClipboardFilePaths, type ClipboardFilePathDeps } from './clipboard-file-paths'

function deps(
  platform: NodeJS.Platform,
  formats: Record<string, string>,
  buffers: Record<string, Buffer> = {}
): ClipboardFilePathDeps {
  return {
    platform,
    readFormat: (format) => formats[format] ?? '',
    readBuffer: (format) => buffers[format] ?? Buffer.alloc(0)
  }
}

describe('readClipboardFilePaths', () => {
  it('reads every Finder item from the macOS filenames plist', () => {
    const plist =
      '<plist><array><string>/Users/a/x.txt</string><string>/Users/a/R&amp;D</string></array></plist>'
    expect(readClipboardFilePaths(deps('darwin', { NSFilenamesPboardType: plist }))).toEqual([
      '/Users/a/x.txt',
      '/Users/a/R&D'
    ])
  })

  it('falls back to public.file-url on macOS', () => {
    expect(
      readClipboardFilePaths(deps('darwin', { 'public.file-url': 'file:///Users/a/b%20c.md' }))
    ).toEqual(['/Users/a/b c.md'])
  })

  it('reads FileNameW on Windows', () => {
    const buffer = Buffer.from('C:\\work\\a.txt\u0000', 'utf16le')
    expect(readClipboardFilePaths(deps('win32', {}, { FileNameW: buffer }))).toEqual([
      'C:\\work\\a.txt'
    ])
  })

  it('reads uri lists and GNOME copied files on Linux', () => {
    expect(
      readClipboardFilePaths(deps('linux', { 'text/uri-list': 'file:///a\r\nfile:///b\r\n' }))
    ).toEqual(['/a', '/b'])
    expect(
      readClipboardFilePaths(
        deps('linux', { 'x-special/gnome-copied-files': 'copy\nfile:///home/u/n.txt' })
      )
    ).toEqual(['/home/u/n.txt'])
  })

  it('reads plain text and failures as no files', () => {
    expect(readClipboardFilePaths(deps('darwin', { 'public.file-url': 'hello' }))).toEqual([])
    const broken: ClipboardFilePathDeps = {
      platform: 'linux',
      readFormat: () => {
        throw new Error('no clipboard')
      },
      readBuffer: () => Buffer.alloc(0)
    }
    expect(readClipboardFilePaths(broken)).toEqual([])
  })
})
