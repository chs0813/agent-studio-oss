import type { OrganizationUnit } from '../../../shared/managed-agent-structure-types'
import {
  StudioWorkshopBindingWriteSchema,
  type StudioWorkshopBindingWrite
} from '../../../shared/studio-workshop-template'

/** Generic structure edits retain provenance; only the main template owner can introduce it. */
export function preserveWorkshopBindings(
  units: OrganizationUnit[],
  previous: OrganizationUnit[],
  input?: StudioWorkshopBindingWrite
): OrganizationUnit[] {
  const write = input === undefined ? undefined : StudioWorkshopBindingWriteSchema.parse(input)
  if (write && !units.some((unit) => unit.id === write.unitId)) {
    throw new Error('studio_workshop_binding_unit_missing')
  }
  return units.map((unit) => {
    const binding =
      write?.unitId === unit.id
        ? write.binding
        : previous.find((old) => old.id === unit.id)?.workshopTemplate
    if (
      unit.workshopTemplate !== undefined &&
      JSON.stringify(unit.workshopTemplate) !== JSON.stringify(binding)
    ) {
      throw new Error('studio_workshop_binding_owner_required')
    }
    return binding ? { ...unit, workshopTemplate: binding } : unit
  })
}
