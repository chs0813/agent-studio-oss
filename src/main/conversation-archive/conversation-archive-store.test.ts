import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConversationArchiveStore } from './conversation-archive-store'

const directories: string[] = []
async function file(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'conversation-archive-'))
  directories.push(directory)
  return join(directory, 'conversation-archive.json')
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('ConversationArchiveStore', () => {
  it('archives and restores keys, and the next process reads the same archive', async () => {
    const path = await file()
    const store = new ConversationArchiveStore(path)
    expect(await store.update({ keys: ['agent:a', 'codex:s1'], archived: true })).toBe(true)
    expect(await store.update({ keys: ['agent:a'], archived: true })).toBe(false)
    expect(await store.update({ keys: ['agent:a'], archived: false })).toBe(true)
    expect(await new ConversationArchiveStore(path).list()).toEqual(['codex:s1'])
  })

  it('treats an unreadable file as an empty archive and rewrites it on the next change', async () => {
    const path = await file()
    await writeFile(path, '{not json', 'utf8')
    const store = new ConversationArchiveStore(path)
    expect(await store.list()).toEqual([])
    await store.update({ keys: ['agent:b'], archived: true })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1, keys: ['agent:b'] })
  })
})
