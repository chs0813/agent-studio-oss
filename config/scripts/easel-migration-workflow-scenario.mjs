import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export function fingerprints(root, prefix = '') {
  const result = {}
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) {
      Object.assign(result, fingerprints(join(root, item.name), name))
    } else if (item.isFile()) {
      result[name] = hash(readFileSync(join(root, item.name)))
    }
  }
  return result
}

export const migrationScenario = {
  name: 'migration',
  async prepare(workspace) {
    const source = join(workspace, 'legacy-source')
    const profile = join(source, 'profiles', 'migration-brand')
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'identity.md'), '# 课程账号\r\n每周二20:00开课，共4节，299元。\r\n')
    writeFileSync(join(profile, 'platforms.md'), 'legacy-account-reference')
    const outputs = join(source, 'outputs', '课程')
    mkdirSync(outputs, { recursive: true })
    writeFileSync(join(outputs, '旧说明.txt'), '每周二20:00开课，共4节，299元。')
    copyFileSync(join(workspace, 'input.png'), join(outputs, '原图.png'))
    writeFileSync(join(source, '.env'), 'fixture-credential-not-imported')
    const program =
      process.env.ORCA_MEDIA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    const template = await runProcess({
      program,
      args: [
        '-X',
        'utf8',
        '-S',
        resolve('resources/plugins/launch/agent-studio.easel/modules/vendor/templates.py'),
        '--root',
        join(source, 'templates'),
        'save',
        'migration-template',
        '--text',
        '每周二20:00开课，共4节，{{price}}元。'
      ]
    })
    assert.equal(template.code, 0, template.stderr)
    writeFileSync(join(workspace, 'source-fingerprints.json'), JSON.stringify(fingerprints(source)))
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    writeFileSync(
      join(workspace, 'migration-task.py'),
      `import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
source=workspace/'legacy-source'
bridge=${JSON.stringify(bridge)}
def call(operation,**params):
 result=subprocess.run([sys.executable,'-X','utf8','-S',bridge,'--workspace',str(workspace)],input=json.dumps(dict(operation=operation,**params)),capture_output=True,text=True,check=True)
 return json.loads(result.stdout)
def snapshot():
 return {p.relative_to(source).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in source.rglob('*') if p.is_file()}
before=snapshot()
plan=call('migrations.plan',sourcePath='legacy-source')
identifier=plan['value']['entry']['id']
applied=call('migrations.apply',id=identifier)
repeated=call('migrations.apply',id=identifier)
call('profiles.select',name='migration-brand')
profile=call('profiles.context')
assets=call('assets.list')
rendered=call('templates.use',name='migration-template',values={'price':'299'},outputPath='outputs/migrated-content-draft.md')
assert snapshot()==before
assert '20:00' in profile['value']['content'] and 'legacy-account-reference' in profile['value']['content']
assert applied['value']['entry']['state']=='applied' and repeated['value']['entry']['id']==identifier
assert len(assets['value']['items'])==2
metadata={'plan':plan,'applied':applied,'repeated':repeated,'profile':profile,'assets':assets,'rendered':rendered,'sourceIntact':True}
(workspace/'module-result.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
print('Generated outputs/migrated-content-draft.md and module-result.json')
`
    )
  },
  prompt(workspace) {
    return [
      'Execute the prepared original-content migration task exactly once. It calls the same Easel module used by the workshop UI, then uses the imported profile, assets and template.',
      `Run: python3 ${shellQuote(join(workspace, 'migration-task.py'))}`,
      'Check success. Do not recreate modules, alter the original fixture, install dependencies or make other provider requests.',
      `Reply with links to both real artifacts: [draft](${join(workspace, 'outputs/migrated-content-draft.md')}) and [metadata](${join(workspace, 'module-result.json')}).`
    ].join('\n')
  },
  verify(workspace) {
    const draft = readFileSync(join(workspace, 'outputs/migrated-content-draft.md'))
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    assert.deepEqual(
      fingerprints(join(workspace, 'legacy-source')),
      JSON.parse(readFileSync(join(workspace, 'source-fingerprints.json'), 'utf8'))
    )
    assert.equal(metadata.applied.value.entry.state, 'applied')
    assert.equal(metadata.plan.value.entry.id, metadata.repeated.value.entry.id)
    assert.equal(metadata.rendered.value.entry.usage_count, 1)
    assert(draft.toString().includes('每周二20:00开课，共4节，299元。'))
    assert.equal(metadata.assets.value.items.length, 2)
    for (const asset of metadata.assets.value.items) {
      assert.equal(`sha256:${hash(readFileSync(join(workspace, asset.path)))}`, asset.sha256)
    }
    return {
      generatedSha256: hash(draft),
      sourceHashes: metadata.rendered.sourceHashes,
      migrationId: metadata.plan.value.entry.id,
      importedObjects: metadata.plan.value.entry.counts,
      sourceIntact: true,
      templateUsageCount: metadata.rendered.value.entry.usage_count
    }
  }
}
