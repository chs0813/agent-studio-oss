import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { scanSessionUsageMeasurements } from './scan-session-usage-measurements'

const request = z
  .object({
    targets: z.array(z.object({ system: z.string(), sessionId: z.string() })),
    claudeProjects: z.string(),
    codexRoots: z.array(z.string()),
    now: z.number().finite()
  })
  .parse(workerData)
void scanSessionUsageMeasurements(request).then((result) => parentPort?.postMessage(result))
