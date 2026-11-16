import { spawnSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { resolve } from 'node:path'

test('music is unavailable in the skill menu and every existing adapter entry', () => {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON || 'python3',
    [
      '-c',
      `
import sys, tempfile
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, sys.argv[1])
import content_skills, content_music, media_backends
from music_availability import UNAVAILABLE_REASON
entry = next(e for e in content_skills.catalogue() if e['name'] == 'ai-music')
read = content_skills.read(entry)['entry']
assert read['taskReady'] is False
assert read['description'].startswith(UNAVAILABLE_REASON)
listed = content_skills.execute(None, {'operation':'skills.list','query':'ai-music'})
assert listed['items'][0]['description'].startswith(UNAVAILABLE_REASON)
for call in [
 lambda: content_skills.execute(None, {'operation':'skills.prepare','name':'ai-music'}),
 lambda: content_music.execute(None, {'operation':'music.run','mode':'check'}),
 lambda: content_music.execute(None, {'operation':'music.run','mode':'generate'}),
 lambda: media_backends.backend('music.run','minimax-music'),
]:
 try: call()
 except ValueError as error: assert str(error) == UNAVAILABLE_REASON
 else: raise AssertionError('Music execution was accepted')
with tempfile.TemporaryDirectory() as directory:
 paths=SimpleNamespace(root=Path(directory).resolve(),workspace=Path(directory).resolve())
 for mode in ['check','generate']:
  try: media_backends.execute(paths,{'operation':'music.run','mode':mode,'provider':'agent-gateway'})
  except ValueError as error: assert str(error)==UNAVAILABLE_REASON
  else: raise AssertionError('Saved music dispatch bypassed retirement')
`,
      resolve('resources/plugins/launch/agent-studio.easel/modules')
    ],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr)
})
