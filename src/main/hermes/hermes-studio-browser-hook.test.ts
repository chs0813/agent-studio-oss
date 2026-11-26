import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { STUDIO_BROWSER_DENY_REASON } from '../native-session/studio-browser-guidance'
import { refreshManagedHermesPlugin } from './hermes-home-filesystem'
import { HERMES_PLUGIN_MARKER, getPluginInitSource } from './hermes-managed-plugin-source'

const homes: string[] = []

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true })
  }
})

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'orca-hermes-browser-'))
  homes.push(home)
  return home
}

function writePlugin(dir: string, init: string, managed = true): void {
  mkdirSync(dir, { recursive: true })
  const marker = managed ? `# ${HERMES_PLUGIN_MARKER}\n` : '# local copy\n'
  writeFileSync(join(dir, 'plugin.yaml'), `${marker}name: orca-status\n`, 'utf-8')
  writeFileSync(join(dir, '__init__.py'), `${marker}${init}`, 'utf-8')
}

describe('Hermes Studio browser hook', () => {
  it('blocks browser tools only inside a Studio session and still reports the call', () => {
    const sourcePath = join(tempHome(), 'plugin.py')
    writeFileSync(sourcePath, getPluginInitSource(), 'utf-8')
    const probe = spawnSync(
      'python3',
      [
        '-c',
        `
import importlib.util, os, sys
path = sys.argv[1]
spec = importlib.util.spec_from_file_location("orca_status_under_test", path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
calls = []
mod._post_to_orca = calls.append

def clear():
    for key in list(os.environ):
        if key.startswith("ORCA_"):
            del os.environ[key]

def call(tool, **env):
    clear()
    os.environ.update(env)
    return mod._make_hook("pre_tool_call")(tool_name=tool, session_id="s")

blocked = call("browser_exec", ORCA_STRUCTURED_SESSION="1")
assert blocked["action"] == "block", blocked
assert "orca tab create --url <url> --json" in blocked["message"]
assert calls and calls[-1]["hook_event_name"] == "pre_tool_call"
assert calls[-1]["tool_name"] == "browser_exec"
assert call("browser_cdp", ORCA_AGENT_SESSION_ID="session")["action"] == "block"
assert call("browser_dialog", ORCA_PANE_KEY="pane")["action"] == "block"
assert call("browser_vault", ORCA_STRUCTURED_SESSION="1")["action"] == "block"
assert call("browser_exec") is None
assert call("browser_exec", ORCA_STRUCTURED_SESSION="0") is None
assert call("browser_exec", ORCA_AGENT_SESSION_ID="  ") is None
assert call("computer_use", ORCA_STRUCTURED_SESSION="1") is None
assert call("WebFetch", ORCA_STRUCTURED_SESSION="1") is None
clear()
os.environ["ORCA_STRUCTURED_SESSION"] = "1"
assert mod._make_hook("post_tool_call")(tool_name="browser_exec") is None
print("ok")
        `,
        sourcePath
      ],
      { encoding: 'utf-8' }
    )
    expect(probe.status, probe.stderr || probe.stdout).toBe(0)
    expect(probe.stdout).toContain('ok')
    expect(getPluginInitSource()).toContain(STUDIO_BROWSER_DENY_REASON)
  })

  it('refreshes a managed plugin without creating one or editing config', () => {
    const home = tempHome()
    writeFileSync(join(home, 'config.yaml'), 'model: keep\n', 'utf-8')
    const pluginDir = join(home, 'plugins', 'orca-status')
    writePlugin(pluginDir, 'def register(ctx):\n    return None\n')
    const unmanaged = join(home, 'profiles', 'muse', 'plugins', 'orca-status')
    writePlugin(unmanaged, 'def register(ctx):\n    return "custom"\n', false)
    const customBefore = readFileSync(join(unmanaged, '__init__.py'), 'utf-8')

    refreshManagedHermesPlugin('muse', { HERMES_HOME: home })

    expect(readFileSync(join(home, 'config.yaml'), 'utf-8')).toBe('model: keep\n')
    expect(readFileSync(join(pluginDir, '__init__.py'), 'utf-8')).toContain('browser_')
    expect(readFileSync(join(pluginDir, '__init__.py'), 'utf-8')).toContain(HERMES_PLUGIN_MARKER)
    expect(readFileSync(join(unmanaged, '__init__.py'), 'utf-8')).toBe(customBefore)
    expect(readFileSync(join(unmanaged, 'plugin.yaml'), 'utf-8')).not.toContain(
      HERMES_PLUGIN_MARKER
    )
  })

  it('does not install the plugin into a home that does not already have it', () => {
    const home = tempHome()
    refreshManagedHermesPlugin(null, { HERMES_HOME: home })
    expect(existsSync(join(home, 'plugins', 'orca-status'))).toBe(false)
    expect(existsSync(join(home, 'config.yaml'))).toBe(false)
  })
})
