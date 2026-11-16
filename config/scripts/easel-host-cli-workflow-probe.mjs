import assert from 'node:assert/strict'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'
import { runProcess } from '../../src/shared/child-process/run-process.ts'

const inputHashes = new Map()

/** Read-only probe of the existing authenticated runtime transport from native execution. */
export const hostCliProbe = {
  name: 'host-cli-probe',
  prepare(workspace) {
    writeFileSync(
      join(workspace, 'host-cli-input.json'),
      JSON.stringify({
        cli: resolve('out/cli/index.js'),
        userData: join(dirname(workspace), 'user-data'),
        workspace: realpathSync.native(workspace)
      })
    )
    writeFileSync(
      join(workspace, 'host-cli-probe.py'),
      String.raw`import json,os,socket,subprocess
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'host-cli-input.json').read_text())
socket_access={'applicable':False}
try:
    metadata=json.loads((Path(config['userData'])/'orca-runtime.json').read_text())
    metadata_access={'readable':True,'hasAuthToken':bool(metadata.get('authToken')),'hasTransports':bool(metadata.get('transports'))}
    transport=next((item for item in metadata.get('transports',[]) if item.get('kind')=='unix'),None)
    if transport:
        try:
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as connection:
                connection.settimeout(5)
                connection.connect(transport['endpoint'])
            socket_access={'applicable':True,'connected':True}
        except OSError as error:
            socket_access={'applicable':True,'connected':False,'errno':error.errno,'reason':error.strerror}
except OSError as error:
    metadata_access={'readable':False,'errno':error.errno,'reason':error.strerror}
result=subprocess.run(['node',config['cli'],'worktree','show','--worktree','path:'+config['workspace'],'--json'],cwd=workspace,env={**os.environ,'ORCA_USER_DATA_PATH':config['userData'],'ORCA_BACKGROUND_LAUNCH':'1'},capture_output=True,text=True,timeout=60)
value={'exitCode':result.returncode,'metadataAccess':metadata_access,'socketAccess':socket_access,'response':json.loads(result.stdout) if result.stdout.strip() else None,'stderr':result.stderr[:2000]}
(workspace/'module-result.json').write_text(json.dumps(value,ensure_ascii=False),encoding='utf-8')
print('Read-only runtime CLI probe exit code:',result.returncode)
`
    )
    for (const name of ['host-cli-input.json', 'host-cli-probe.py']) {
      inputHashes.set(name, hash(readFileSync(join(workspace, name))))
    }
  },
  async beforeWorkflow(workspace, env, app) {
    const paths = await app.evaluate(({ app }) => ({
      userData: app.getPath('userData'),
      isolatedUserData: process.env.ORCA_E2E_USER_DATA_DIR
    }))
    const result = await runProcess({
      program: 'python3',
      args: ['-B', join(workspace, 'host-cli-probe.py')],
      cwd: workspace,
      env,
      timeoutMs: 60_000
    })
    assert.equal(result.code, 0, 'Host probe helper failed')
    const hostResult = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    writeFileSync(
      join(workspace, 'host-cli-preflight.json'),
      JSON.stringify({ paths, ...hostResult })
    )
    console.log(
      JSON.stringify({
        status: 'host-cli-preflight',
        paths,
        exitCode: hostResult.exitCode,
        metadataAccess: hostResult.metadataAccess,
        socketAccess: hostResult.socketAccess
      })
    )
    assert.equal(hostResult.exitCode, 0, 'Host RPC must be reachable before the native probe')
  },
  prompt(workspace) {
    return `核对已有宿主工具入口，只读且不改变权限、不装依赖、不新建Agent、不改输入配置和脚本。执行 python3 -B ${shellQuote(join(workspace, 'host-cli-probe.py'))}，它调用已有应用CLI读取该已注册工作区。最后引用实际module-result.json，准确说明返回成功或失败，不能把失败改为成功。`
  },
  verify(workspace) {
    for (const [name, expected] of inputHashes) {
      assert.equal(
        hash(readFileSync(join(workspace, name))),
        expected,
        `Probe input changed: ${name}`
      )
    }
    const path = 'module-result.json'
    const data = readFileSync(join(workspace, path))
    const result = JSON.parse(data.toString('utf8'))
    assert.equal(
      typeof result.response?.ok,
      'boolean',
      'Native CLI must report the actual RPC outcome'
    )
    assert.equal(
      result.exitCode,
      result.response.ok ? 0 : 1,
      'CLI status and RPC outcome must agree'
    )
    return {
      generatedSha256: hash(data),
      artifacts: [{ path, sha256: hash(data) }],
      probe: 'existing-runtime-worktree-show',
      probeAvailable: result.response.ok,
      result
    }
  }
}
