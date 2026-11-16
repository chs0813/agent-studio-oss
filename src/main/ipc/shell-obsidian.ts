import { ipcMain, shell } from 'electron'
import { z } from 'zod'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

export function parseObsidianSourceUrl(input: unknown): string {
  const raw = z.string().min(1).max(8192).parse(input)
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('invalid_obsidian_source_url')
  }
  const keys = [...url.searchParams.keys()]
  const vault = url.searchParams.get('vault') ?? ''
  const file = url.searchParams.get('file') ?? ''
  const hasControlCharacter = [...raw, ...vault, ...file].some(
    (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
  )
  if (
    hasControlCharacter ||
    url.protocol !== 'obsidian:' ||
    url.host !== 'open' ||
    url.username ||
    url.password ||
    url.pathname ||
    url.hash ||
    keys.length !== 2 ||
    keys.filter((key) => key === 'vault').length !== 1 ||
    keys.filter((key) => key === 'file').length !== 1 ||
    !vault.trim() ||
    vault.length > 256 ||
    /[/\\:]/u.test(vault) ||
    !file.trim() ||
    /[\\:]/u.test(file) ||
    file.startsWith('/') ||
    file.split('/').some((segment) => segment === '..')
  ) {
    throw new Error('invalid_obsidian_source_url')
  }
  return url.toString()
}

export function registerObsidianSourceHandler(): void {
  ipcMain.handle('shell:openObsidianUrl', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return shell.openExternal(parseObsidianSourceUrl(input))
  })
}
