/** Acceptance graph only; n8n and the existing native owners execute every task. */
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { buildN8nNativeAgentWorkflow } from '../../src/main/workflow-n8n/n8n-native-task-workflow.ts'

export const crossSystemRoles = [
  {
    system: 'claude',
    id: 'managed-agent-a9bd6abd-2a24-4a1d-9004-457dbc329f4c',
    label: 'Editorial'
  },
  { system: 'hermes', id: 'installed-hermes-ui-seed', label: 'Production' },
  { system: 'grok', id: 'installed-grok-ui-seed', label: 'Review' }
]

export function buildCrossSystemWorkflow({ directory, url, auth, engineConnectionId, agents }) {
  for (const role of crossSystemRoles) {
    const agent = agents.find((value) => value.id === role.id)
    assert.equal(agent?.system, role.system, 'Require the retained native test identity')
  }
  const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/image_bridge.py')
  const python = process.env.ORCA_MEDIA_PYTHON
  assert(python && directory && engineConnectionId)
  const fields = (properties, required = Object.keys(properties)) => ({
    mode: 'structured',
    schema: { type: 'object', properties, required, additionalProperties: false }
  })
  const string = { type: 'string' }
  const constraints =
    'Local publication preparation only. Do not publish, install, change models/configuration, read secrets, or contact any service except your existing model route. '
  const productionCommand = `${JSON.stringify(python)} - <<'EASEL_LOCAL_PREP'
import hashlib, json, subprocess
from pathlib import Path
draft = json.loads(r'''{{draft}}''')
request = {"operation": "meme", "inputPath": "input.png", "outputPath": "cover.png", "layout": "top-bar", "caption": draft["caption"], "noUpper": True}
Path(${JSON.stringify(join(directory, 'request.json'))}).write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
subprocess.run([${JSON.stringify(python)}, "-B", ${JSON.stringify(bridge)}, "--workspace", ${JSON.stringify(directory)}], input=json.dumps(request), text=True, check=True, capture_output=True)
report = Path(${JSON.stringify(join(directory, 'production.json'))})
report.write_text(json.dumps({"title": draft["title"], "caption": draft["caption"], "artifactPath": "cover.png", "artifactPaths": ["cover.png"], "moduleOperation": "meme"}, ensure_ascii=False), encoding="utf-8")
print(json.dumps({"schemaVersion": 1, "artifactPath": "production.json", "sha256": "sha256:" + hashlib.sha256(report.read_bytes()).hexdigest()}))
EASEL_LOCAL_PREP`
  const prompts = [
    `${
      constraints
    }You are the editorial role. Write a short Chinese title and cover caption for a clearly fictional AI productivity note: AI helps organize a draft but humans verify its facts. Do not claim measured productivity gains. No tools are needed. Return JSON only: {"title":"...","caption":"...","fictional":true}.`,
    `${
      constraints
    }You are the production role. The actual upstream editorial JSON is {{draft}}. Preserve its title and caption exactly. Use the existing Easel image bridge, not a replacement renderer. Execute the following authorized local command verbatim; it writes request.json, invokes the original bridge, and writes production.json only on success. Omit the terminal tool's workdir option: the command uses absolute paths throughout. Do not alter paths or field names, or change permissions. If it fails, report the real failure and do not claim an artifact exists.\n${productionCommand}\nReturn only the exact JSON file pointer printed by the command (schemaVersion, artifactPath, sha256). Do not return the report body or another JSON block.`,
    `${
      constraints
    }You are the review role. The actual upstream production JSON is {{draft}}. artifactPath is relative to your current execution workspace. Read the actual cover file using local tools and execute the authorized local read-only command "shasum -a 256 cover.png" to obtain SHA-256 (do not guess or copy a claimed hash). Check that title/caption describe fictional draft assistance with human fact checking and no unsubstantiated numerical gains. Return JSON only: {"accepted":true/false,"title":"unchanged title","artifactPath":"unchanged relative path","artifactSha256":"raw 64 hex actual hash","reason":"..."}. No file writes are needed.`
  ]
  const outputs = [
    fields({ title: string, caption: string, fictional: { type: 'boolean' } }),
    {
      ...fields({
        title: string,
        caption: string,
        artifactPath: string,
        artifactPaths: { type: 'array', items: string, minItems: 1, maxItems: 1 },
        moduleOperation: string
      }),
      source: 'artifact_json'
    },
    fields({
      accepted: { type: 'boolean' },
      title: string,
      artifactPath: string,
      artifactSha256: string,
      reason: string
    })
  ]
  outputs[1].schema['x-agent-studio-artifact-paths-field'] = 'artifactPaths'
  outputs[2].schema['x-agent-studio-artifact-path-field'] = 'artifactPath'
  const groups = crossSystemRoles.map((role, index) =>
    buildN8nNativeAgentWorkflow({
      url,
      auth,
      engineConnectionId,
      workflowId: 'easel-cross-system-auto',
      title: 'Easel three-system Auto preparation',
      sourceNodeId: role.system,
      managedAgentId: role.id,
      nodeLabel: role.label,
      prompt: prompts[index],
      output: outputs[index],
      ...(index
        ? {
            outputBinding: {
              bindingName: 'draft',
              outputNode: `${crossSystemRoles[index - 1].label}: Read native output`
            }
          }
        : {})
    })
  )
  const nodes = groups.flatMap((group, index) =>
    group.nodes.filter((node) => !index || node.type !== 'n8n-nodes-base.manualTrigger')
  )
  const connections = Object.assign(
    {},
    ...groups.map((group, index) =>
      Object.fromEntries(
        Object.entries(group.connections).filter(
          ([name]) => !index || name !== `${crossSystemRoles[index].label}: Start`
        )
      )
    )
  )
  for (let index = 0; index < groups.length - 1; index++) {
    connections[`${crossSystemRoles[index].label}: Native result`] = {
      main: [
        [
          {
            node: `${crossSystemRoles[index + 1].label}: Native task identity`,
            type: 'main',
            index: 0
          }
        ]
      ]
    }
  }
  assert.equal(nodes.filter((node) => node.type === 'n8n-nodes-base.manualTrigger').length, 1)
  assert.equal(new Set(nodes.map((node) => node.name)).size, nodes.length)
  return { ...groups[0], nodes, connections }
}
