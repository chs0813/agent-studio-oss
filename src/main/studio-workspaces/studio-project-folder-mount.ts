import { app, shell, type BrowserWindow } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Store } from '../persistence'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'
import { StudioWorkspaceRootsSchema } from '../../shared/studio-workspace-roots'
import { isGitRepo } from '../git/repo'
import { addLocalRepoFromPath } from '../ipc/repos/local-repo-registration'
import { notifyReposChanged } from '../ipc/repos/repos-changed-notification'
import { invalidateAuthorizedRootsCache } from '../ipc/registered-worktree-roots-cache'
import { isMountedStudioProject, planStudioProjectFolders } from './studio-project-folder-reconcile'

const PROJECTS_FOLDER = '项目'
type MountLookupStore = Pick<Store, 'getRepo'>

const RECONCILE_INTERVAL_MS = 60_000
const WATCH_DEBOUNCE_MS = 800

type Mount = {
  store: Store
  mainWindow: BrowserWindow
  root: string
  watcher: FSWatcher | null
  interval: ReturnType<typeof setInterval>
  debounce: ReturnType<typeof setTimeout> | null
  running: Promise<void> | null
  again: boolean
}

let active: Mount | null = null

function projectsRoot(store: Store): string {
  const roots = StudioWorkspaceRootsSchema.parse(store.getSettings().studioWorkspaceRoots ?? {})
  const base = roots[LOCAL_EXECUTION_HOST_ID] ?? join(app.getPath('documents'), 'Agent Studio')
  return join(base, PROJECTS_FOLDER)
}

/** Child folders of the root, or null when the root itself cannot be read. */
async function listChildren(root: string): Promise<string[] | null> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => join(root, entry.name))
  } catch {
    return null
  }
}

async function reconcileOnce(mount: Mount): Promise<void> {
  const children = await listChildren(mount.root)
  // Why: an unreadable root (unmounted volume, permission change) says nothing about the
  // projects in it, so it must never be read as "every project was deleted".
  if (!children) {
    return
  }
  const plan = planStudioProjectFolders({
    root: mount.root,
    children,
    repos: mount.store.getRepos()
  })
  let changed = false
  for (const path of plan.add) {
    const result = await addLocalRepoFromPath(mount.store, path, isGitRepo(path) ? 'git' : 'folder')
    if ('error' in result) {
      console.warn('[studio-project-mount] could not mount', path, result.error)
    } else if (!result.alreadyExisted) {
      changed = true
    }
  }
  for (const repo of plan.remove) {
    mount.store.removeProject(repo.id)
    changed = true
  }
  if (changed) {
    invalidateAuthorizedRootsCache()
    notifyReposChanged(mount.mainWindow)
  }
}

function reconcile(mount: Mount): void {
  if (mount.running) {
    mount.again = true
    return
  }
  mount.running = reconcileOnce(mount)
    .catch((err) => console.error('[studio-project-mount] reconcile failed', err))
    .finally(() => {
      mount.running = null
      if (mount.again && active === mount) {
        mount.again = false
        reconcile(mount)
      }
    })
}

function startWatcher(mount: Mount): void {
  try {
    mount.watcher = watch(mount.root, () => {
      if (mount.debounce) {
        clearTimeout(mount.debounce)
      }
      mount.debounce = setTimeout(() => reconcile(mount), WATCH_DEBOUNCE_MS)
    })
    mount.watcher.on('error', () => {
      mount.watcher?.close()
      mount.watcher = null
    })
  } catch {
    // Why: the root may not exist yet; the periodic pass picks it up once it does.
    mount.watcher = null
  }
}

/**
 * Keeps the projects in `<Studio root>/项目` in step with its child folders: a new folder
 * becomes a project, a deleted folder takes its project with it. The folder is the project, so
 * file edits are already shared both ways. Why a singleton: window re-creation re-runs window
 * services, and two watchers would race each other's adds.
 */
export function startStudioProjectFolderMount(store: Store, mainWindow: BrowserWindow): void {
  stopStudioProjectFolderMount()
  const mount: Mount = {
    store,
    mainWindow,
    root: projectsRoot(store),
    watcher: null,
    interval: setInterval(() => {
      if (!mount.watcher) {
        startWatcher(mount)
      }
      reconcile(mount)
    }, RECONCILE_INTERVAL_MS),
    debounce: null,
    running: null,
    again: false
  }
  active = mount
  startWatcher(mount)
  reconcile(mount)
  mainWindow.once('closed', () => {
    if (active === mount) {
      stopStudioProjectFolderMount()
    }
  })
}

export function stopStudioProjectFolderMount(): void {
  if (!active) {
    return
  }
  active.watcher?.close()
  clearInterval(active.interval)
  if (active.debounce) {
    clearTimeout(active.debounce)
  }
  active = null
}

/** Whether removing this project from Studio also moves its folder to the Trash. */
export function isStudioMountedProject(store: MountLookupStore, repoId: string): boolean {
  const repo = store.getRepo(repoId)
  return !!repo && !!active && isMountedStudioProject(repo, active.root)
}

/**
 * Called before Studio removes a project. Why: a mounted project is its folder, so keeping the
 * folder would only have the next pass mount it straight back. The Trash keeps it recoverable;
 * a failed move throws so the project is never dropped while its folder stays behind.
 */
export async function trashMountedStudioProject(
  store: MountLookupStore,
  repoId: string
): Promise<void> {
  const repo = store.getRepo(repoId)
  // Why the running mount's root: without a mount nothing would remount the folder, so there
  // is no reason to move it.
  if (repo && active && isMountedStudioProject(repo, active.root)) {
    await shell.trashItem(repo.path)
  }
}
