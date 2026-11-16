export type StudioDiagnosticEntry = Readonly<{
  id: string
  name: string
  at: string
  durationMs: number | null
  fields: Readonly<Record<string, string>>
}>
