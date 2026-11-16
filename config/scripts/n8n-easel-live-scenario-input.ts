import { z } from 'zod'

export const getObservationTimeoutMs = (scenario: string | undefined): number | null =>
  ['novels', 'memes', 'writingvoice', 'videoarticle', 'paperprobe', 'paperhostprobe'].includes(
    scenario ?? ''
  )
    ? null
    : 600_000

export const easelLiveWorkflowInputSchema = z.object({
  ORCA_N8N_LIVE_EASEL_SCENARIO: z.enum([
    'image',
    'content',
    'skills',
    'production',
    'fullproduction',
    'recipes',
    'reusable',
    'assets',
    'assetarchive',
    'assetdates',
    'profiles',
    'calendarlog',
    'publishlog',
    'information',
    'imageediting',
    'charts',
    'novels',
    'memes',
    'writingvoice',
    'videoarticle',
    'paperprobe',
    'paperhostprobe'
  ]),
  ORCA_N8N_EASEL_SOURCE_ROOT: z.string().min(1),
  ORCA_N8N_EASEL_AGENT_PROFILE: z.string().min(1),
  ORCA_N8N_EASEL_AGENT_ID: z.string().min(1)
})

// Run the consumer's existing prepare/prompt/verify with its source root as cwd.
// This neither launches Electron nor rebuilds or copies the business modules.
export const scenarioProgram = `
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [root, name, action, workspace] = process.argv.slice(1);
const module = await import(pathToFileURL(join(root, 'config/scripts', 'easel-' + name + '-workflow-scenario.mjs')).href);
const scenario = module[name + 'Scenario'];
try {
if (action === 'prepare') {
  copyFileSync(join(root, 'tests/fixtures/easel/image-input.png'), join(workspace, 'input.png'));
  await scenario.prepare(workspace);
  process.stdout.write(JSON.stringify({ prompt: scenario.prompt(workspace) }));
} else {
  process.stdout.write(JSON.stringify(await scenario.verify(workspace)));
}
} catch (error) {
  // A foreign Bun stack must not be parsed as a Vitest source-map location.
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
`
