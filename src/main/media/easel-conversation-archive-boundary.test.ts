import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '../../shared/child-process/run-process'

let directory = ''
afterEach(() => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
  }
})

it('rejects an oversized imported archive before invoking the whole-text reader', async () => {
  directory = mkdtempSync(join(tmpdir(), 'easel-conversation-boundary-'))
  const result = await runProcess({
    program: process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
    args: [
      '-B',
      '-c',
      `
import sys
import json
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import content_assets
import content_conversation
from content_paths import ContentPaths
paths = ContentPaths(Path(sys.argv[2]))
source = paths.workspace / "oversized.json"
with source.open("wb") as stream:
    stream.truncate(16 * 1024 * 1024 + 1)
index_path, data = content_assets.index(paths)
asset = content_assets.import_file(paths, source, data)
from content_paths import atomic_json
atomic_json(index_path, data)
original = content_assets.execute
def guarded_reader(paths, request):
    if request["operation"] == "assets.readText":
        raise AssertionError("Whole-text reader invoked before archive size validation")
    return original(paths, request)
with patch.object(content_assets, "execute", side_effect=guarded_reader):
    try:
        content_conversation.archive(paths, asset["id"])
    except ValueError as error:
        assert "Browser archive exceeds 16 MiB" in str(error)
    else:
        raise AssertionError("Oversized archive was accepted")
assert source.stat().st_size == 16 * 1024 * 1024 + 1
assert paths.workspace_file(asset["path"]).stat().st_size == source.stat().st_size
limit = 16 * 1024 * 1024
session = {"id": "exact-limit", "title": "Public fixture", "created": 1700000000000,
           "messages": [{"role": "user", "content": "BEGIN界END"}]}
value = {"format": "easel-browser-ui", "version": 1, "exportedAt": "2026-10-15T00:00:00.000Z",
         "storage": {"easel_sessions": [session]}}
encode = lambda: json.dumps(value, ensure_ascii=False).encode("utf-8")
session["messages"][0]["content"] = "BEGIN" + "界" * ((limit - len(encode())) // 3) + "界END"
raw = encode()
source = paths.workspace / "exact-limit.json"
source.write_bytes(raw + b" " * (limit - len(raw)))
assert source.stat().st_size == limit
index_path, data = content_assets.index(paths)
asset = content_assets.import_file(paths, source, data)
atomic_json(index_path, data)
entry, sessions = content_conversation.archive(paths, asset["id"])
assert entry == asset
assert sessions[0]["messages"][0]["content"] == session["messages"][0]["content"]
print("oversized archive rejected before whole-text read; original and imported files preserved")
print("exact 16 MiB UTF-8 archive retained complete history")
`,
      resolve('resources/plugins/launch/agent-studio.easel/modules'),
      directory
    ],
    timeoutMs: 15000
  })
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('rejected before whole-text read')
  expect(result.stdout).toContain('exact 16 MiB UTF-8 archive retained complete history')
})
