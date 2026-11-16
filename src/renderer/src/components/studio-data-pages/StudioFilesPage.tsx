import { useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { readRuntimeDirectory } from '@/runtime/runtime-file-mutation-client'
import { importExternalPathsToRuntime } from '@/runtime/runtime-file-import-client'
import type { DirEntry } from '../../../../shared/filesystem-entry-types'
import type { StudioFileRoot } from './studio-file-catalog'
import {
  loadStudioFileRoots,
  studioFileContext,
  studioFileUploadContext,
  studioFilePath
} from './studio-file-runtime'
import { StudioFilePreview } from './StudioFilePreview'
import { StudioFileList } from './StudioFileList'

const rootKey = (root: StudioFileRoot): string => JSON.stringify([root.executionHostId, root.id])
export function StudioFilesPage(): React.JSX.Element {
  const [roots, setRoots] = useState<StudioFileRoot[]>([])
  const [root, setRoot] = useState<StudioFileRoot | null>(null)
  const [segments, setSegments] = useState<string[]>([])
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [result, setResult] = useState<{ imported: number; failed: number } | null>(null)
  const [preview, setPreview] = useState<string[] | null>(null)
  const [generation, setGeneration] = useState(0)
  const [directoryGeneration, setDirectoryGeneration] = useState(0)
  useEffect(() => {
    let current = true
    setCatalogLoading(true)
    setFailed(false)
    void loadStudioFileRoots()
      .then((value) => {
        if (current) {
          setRoots(value)
          setRoot(
            (previous) =>
              value.find(
                (item) =>
                  previous && rootKey(item) === rootKey(previous) && item.path === previous.path
              ) ??
              value[0] ??
              null
          )
          setSegments([])
          setResult(null)
        }
      })
      .catch(() => {
        if (current) {
          setRoots([])
          setRoot(null)
          setFailed(true)
        }
      })
      .finally(() => {
        if (current) {
          setCatalogLoading(false)
        }
      })
    return () => {
      current = false
    }
  }, [generation])
  useEffect(() => {
    let current = true
    setEntries([])
    if (!root) {
      setLoading(false)
      return () => {
        current = false
      }
    }
    const selectedRoot = root
    setLoading(true)
    setFailed(false)
    async function load(): Promise<void> {
      try {
        const value = await readRuntimeDirectory(
          studioFileContext(selectedRoot),
          studioFilePath(selectedRoot, segments)
        )
        if (current) {
          setEntries(
            value.sort(
              (a, b) =>
                Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name)
            )
          )
        }
      } catch {
        if (current) {
          setFailed(true)
        }
      } finally {
        if (current) {
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      current = false
    }
  }, [root, segments, directoryGeneration])
  async function upload(): Promise<void> {
    if (!root) {
      return
    }
    setUploading(true)
    setResult(null)
    setFailed(false)
    try {
      const { context, assertCurrent } = studioFileUploadContext(root)
      const destination = studioFilePath(root, segments)
      const selected = await window.api.shell.pickAttachment()
      if (!selected) {
        return
      }
      assertCurrent()
      const receipt = await importExternalPathsToRuntime(context, [selected], destination, {
        assertCurrent
      })
      setResult({
        imported: receipt.results.filter((item) => item.status === 'imported').length,
        failed: receipt.results.filter((item) => item.status !== 'imported').length
      })
      setDirectoryGeneration((value) => value + 1)
    } catch {
      setFailed(true)
    } finally {
      setUploading(false)
    }
  }
  const busy = loading || uploading || catalogLoading
  return (
    <main data-studio-page="studio-files" className="space-y-5 p-5">
      <header>
        <h1 className="text-xl font-semibold">
          {translate('agentStudio.dataPages.files.title', 'Files')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {translate(
            'agentStudio.dataPages.files.description',
            'Browse registered Studio directories and upload files. Easel owns asset indexing and search.'
          )}
        </p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 text-sm">
          {translate('agentStudio.dataPages.files.directory', 'Registered directory')}
          <select
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={root ? rootKey(root) : ''}
            disabled={busy}
            onChange={(event) => {
              setRoot(roots.find((item) => rootKey(item) === event.target.value) ?? null)
              setSegments([])
              setResult(null)
              setPreview(null)
            }}
          >
            {!root ? (
              <option value="">
                {translate(
                  'agentStudio.dataPages.files.empty',
                  'No ready Studio directories registered.'
                )}
              </option>
            ) : null}
            {roots.map((item) => (
              <option key={rootKey(item)} value={rootKey(item)}>
                {item.displayName}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setGeneration((value) => value + 1)}
        >
          {translate('agentStudio.dataPages.common.refresh', 'Refresh')}
        </Button>
        <Button disabled={!root || busy} onClick={() => void upload()}>
          <Upload className="mr-2 size-4" />
          {translate('agentStudio.dataPages.files.upload', 'Upload file')}
        </Button>
      </div>
      {root ? (
        <section className="space-y-2 rounded-lg border p-4">
          <p className="break-all text-sm">{studioFilePath(root, segments)}</p>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.dataPages.files.access',
              'Read and upload access is checked by the original workspace and filesystem owner. Unavailable hosts are not treated as empty directories.'
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.dataPages.files.metadata',
              'Asset source, license and tags remain in the original .meta.json sidecars. Browse those files here; Easel manages their indexing.'
            )}
          </p>
        </section>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {translate(
            'agentStudio.dataPages.files.failed',
            'The directory, file or execution host is unavailable, or access was denied. Refresh and verify the original owner.'
          )}
        </p>
      ) : null}
      {result ? (
        <p role="status" className="text-sm">
          {translate(
            'agentStudio.dataPages.files.uploadResult',
            'Imported {{imported}}; skipped or failed {{failed}}.',
            result
          )}
        </p>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm text-muted-foreground">
          {translate('agentStudio.dataPages.common.loading', 'Loading…')}
        </p>
      ) : null}
      {root ? (
        <StudioFileList
          entries={entries}
          busy={busy}
          failed={failed}
          canGoUp={segments.length > 0}
          onParent={() => {
            setSegments((current) => current.slice(0, -1))
            setResult(null)
          }}
          onActivate={(entry) => {
            if (entry.isDirectory) {
              setSegments((current) => [...current, entry.name])
              setResult(null)
            } else {
              setPreview([...segments, entry.name])
            }
          }}
        />
      ) : null}
      {!catalogLoading && !failed && !root ? (
        <p className="text-sm text-muted-foreground">
          {translate(
            'agentStudio.dataPages.files.empty',
            'No ready Studio directories registered.'
          )}
        </p>
      ) : null}
      {root && preview ? (
        <StudioFilePreview root={root} segments={preview} onClose={() => setPreview(null)} />
      ) : null}
    </main>
  )
}
