import { workflowInputFieldsFromSchema } from '../../../../shared/agent-studio/workflow-variable-contract'
import type { JsonSchemaObject } from '../../../../shared/agent-studio/workflow-v2-types'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

export function WorkflowTicketInputFields({
  schema,
  values,
  onChange
}: {
  schema: JsonSchemaObject
  values: Record<string, string>
  onChange: (values: Record<string, string>) => void
}): React.JSX.Element {
  return (
    <div className="space-y-3">
      {workflowInputFieldsFromSchema(schema).map((field) => (
        <div key={field.name} className="space-y-1">
          <Label htmlFor={`workflow-input-${field.name}`}>
            {field.name}
            {field.required ? ' *' : ''}
          </Label>
          {field.type === 'object' || field.type === 'array' ? (
            <Textarea
              id={`workflow-input-${field.name}`}
              maxLength={32000}
              placeholder="JSON"
              value={values[field.name] ?? ''}
              onChange={(event) => onChange({ ...values, [field.name]: event.currentTarget.value })}
            />
          ) : field.type === 'boolean' ? (
            <Select
              value={values[field.name] || 'unset'}
              onValueChange={(value) =>
                onChange({ ...values, [field.name]: value === 'unset' ? '' : value })
              }
            >
              <SelectTrigger id={`workflow-input-${field.name}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">—</SelectItem>
                <SelectItem value="true">true</SelectItem>
                <SelectItem value="false">false</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Input
              id={`workflow-input-${field.name}`}
              type={field.type === 'number' ? 'number' : 'text'}
              maxLength={32000}
              value={values[field.name] ?? ''}
              onChange={(event) => onChange({ ...values, [field.name]: event.currentTarget.value })}
            />
          )}
        </div>
      ))}
    </div>
  )
}
