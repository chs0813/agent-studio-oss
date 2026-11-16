import { createHash } from 'node:crypto'
export const externalTaskHash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
