import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { n8nReviewTaskCopy as copy } from '@/i18n/n8n-review-task-copy'

export function N8nReviewTaskSelect({
  label,
  value,
  onChange,
  options
}: {
  label: string
  value: string
  onChange(value: string): void
  options: { id: string; name: string; disabled?: boolean }[]
}): React.JSX.Element {
  return (
    <label className="min-w-0 space-y-1 text-sm">
      <span>{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          aria-label={label}
          className="w-full min-w-0"
          title={options.find((option) => option.id === value)?.name}
        >
          <SelectValue placeholder={copy('choose')} className="truncate" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} disabled={option.disabled}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}
