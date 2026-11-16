// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type * as ReactModule from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat-session-options'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: Record<string, string | number>) => {
    if (!values) {
      return fallback
    }
    return Object.entries(values).reduce(
      (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
      fallback
    )
  }
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  )
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}))

vi.mock('@/components/ui/dropdown-menu', () => {
  const React = require('react') as typeof ReactModule
  return {
    DropdownMenu: ({
      children,
      defaultOpen,
      onOpenChange
    }: {
      children: React.ReactNode
      defaultOpen?: boolean
      onOpenChange?: (open: boolean) => void
    }) => (
      <div
        data-testid="dropdown-root"
        data-open={defaultOpen ? 'true' : 'false'}
        onClick={() => onOpenChange?.(true)}
      >
        {children}
      </div>
    ),
    DropdownMenuTrigger: ({
      children,
      disabled
    }: {
      children: React.ReactNode
      disabled?: boolean
    }) => <div data-disabled={disabled || undefined}>{children}</div>,
    DropdownMenuContent: ({
      children,
      side,
      collisionPadding,
      className
    }: {
      children: React.ReactNode
      side?: string
      collisionPadding?: number
      className?: string
    }) => (
      <div
        data-testid="session-option-menu"
        data-side={side}
        data-collision-padding={collisionPadding}
        className={className}
      >
        {children}
      </div>
    ),
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuItem: ({
      children,
      disabled,
      onSelect
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & { onSelect?: () => void }) => (
      <button disabled={disabled} onClick={() => onSelect?.()}>
        {children}
      </button>
    ),
    // Why: exercises value binding + onValueChange contract the real Radix
    // group provides; selected value is exposed via data-radio-value.
    DropdownMenuRadioGroup: ({
      children,
      value,
      onValueChange
    }: {
      children: React.ReactNode
      value?: string
      onValueChange?: (value: string) => void
    }) => (
      <div
        role="radiogroup"
        data-radio-value={value ?? ''}
        data-on-value-change={onValueChange ? '1' : '0'}
      >
        {React.Children.map(children, (child) => {
          if (!React.isValidElement(child)) {
            return child
          }
          const props = child.props as {
            value?: string
            disabled?: boolean
            children?: React.ReactNode
          }
          const selected = props.value !== undefined && props.value === value
          return (
            <button
              key={props.value}
              role="radio"
              aria-checked={selected}
              disabled={props.disabled}
              data-value={props.value}
              data-state={selected ? 'checked' : 'unchecked'}
              onClick={() => {
                if (props.value !== undefined) {
                  onValueChange?.(props.value)
                }
              }}
            >
              {props.children}
            </button>
          )
        })}
      </div>
    ),
    DropdownMenuRadioItem: ({
      children,
      disabled,
      value
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) => (
      // Why: parent RadioGroup mock reads `value` via Children.map — keep it on
      // props even though native span has no value attribute.
      <span
        data-radio-item
        data-disabled={disabled || undefined}
        {...({ value } as Record<string, string>)}
      >
        {children}
      </span>
    )
  }
})

import { NativeChatSessionOptionPickers } from './NativeChatSessionOptionPickers'

const surface = {
  getSnapshot: vi.fn(() => []),
  setOption: vi.fn(),
  invokeAction: vi.fn(),
  subscribe: vi.fn(() => vi.fn())
}

it('reads the native directory when the model menu opens', () => {
  const refresh = vi.fn()
  render(
    <NativeChatSessionOptionPickers
      surface={{ ...surface, refresh }}
      snapshot={[model()]}
      isWorking={false}
    />
  )
  expect(refresh).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByTestId('dropdown-root')[0])
  expect(refresh).toHaveBeenCalledOnce()
})

it('blocks model selection until the native directory refresh finishes', async () => {
  let finish: (() => void) | undefined
  const refresh = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  render(
    <NativeChatSessionOptionPickers
      surface={{ ...surface, refresh }}
      snapshot={[model()]}
      isWorking={false}
    />
  )
  fireEvent.click(screen.getAllByTestId('dropdown-root')[0])
  expect(screen.getAllByRole('radio').every((radio) => radio.hasAttribute('disabled'))).toBe(true)
  expect(surface.setOption).not.toHaveBeenCalled()
  finish?.()
  await waitFor(() =>
    expect(screen.getAllByRole('radio').some((radio) => !radio.hasAttribute('disabled'))).toBe(true)
  )
})

it('reads once for a requested model menu and does not loop when its snapshot updates', () => {
  const refresh = vi.fn()
  const props = {
    surface: { ...surface, refresh },
    snapshot: [model()],
    isWorking: false,
    pickerRequest: { id: 'model', sequence: 1 }
  }
  const view = render(<NativeChatSessionOptionPickers {...props} />)
  expect(refresh).toHaveBeenCalledOnce()
  view.rerender(<NativeChatSessionOptionPickers {...props} snapshot={[model()]} />)
  expect(refresh).toHaveBeenCalledOnce()
})

it('searches native model groups and dispatches the original model value', async () => {
  surface.setOption.mockResolvedValue({ snapshot: [] })
  const snapshot: SessionOptionDescriptor[] = [
    {
      id: 'model',
      label: 'Model',
      category: 'model',
      transport: 'agent-session',
      valueSource: 'reported',
      settable: true,
      kind: {
        type: 'select',
        currentValue: 'original-a',
        choices: [
          { value: 'original-a', label: 'Model A', group: 'Provider A' },
          { value: 'original-b', label: 'Model B', group: 'Provider B' }
        ]
      }
    }
  ]
  render(<NativeChatSessionOptionPickers surface={surface} snapshot={snapshot} isWorking={false} />)
  expect(screen.getByText('Provider A')).toBeTruthy()
  expect(screen.getByText('Provider B')).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), {
    target: { value: 'Provider B' }
  })
  expect(screen.queryByText('Provider A')).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: 'Model B' }))
  await waitFor(() => expect(surface.setOption).toHaveBeenCalledWith('model', 'original-b'))
})

it('keeps a categoryless ACP model in the main model picker and other modes separate', async () => {
  surface.setOption.mockClear()
  surface.setOption.mockResolvedValue({ snapshot: [] })
  const snapshot: SessionOptionDescriptor[] = [
    {
      id: 'model',
      label: 'Model',
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'reported',
      settable: true,
      kind: {
        type: 'select',
        currentValue: 'grok-4.7',
        choices: [
          { value: 'grok-4.7', label: 'Grok 4.7' },
          { value: 'grok-4.8', label: 'Grok 4.8' }
        ]
      }
    },
    {
      id: 'permissionMode',
      label: 'Permissions',
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'reported',
      settable: true,
      kind: {
        type: 'select',
        currentValue: 'plan',
        choices: [
          { value: 'plan', label: 'Plan' },
          { value: 'always', label: 'Always' }
        ]
      }
    }
  ]

  render(<NativeChatSessionOptionPickers surface={surface} snapshot={snapshot} isWorking={false} />)

  expect(screen.getByRole('button', { name: 'Model Grok 4.7' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Session options Plan mode' })).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Search models' })).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: 'Grok 4.8' }))
  await waitFor(() => expect(surface.setOption).toHaveBeenCalledWith('model', 'grok-4.8'))
  fireEvent.click(screen.getByRole('radio', { name: 'Always' }))
  await waitFor(() => expect(surface.setOption).toHaveBeenCalledWith('permissionMode', 'always'))
})

it('renders native reasoning controls even when the provider exposes no model picker', () => {
  render(
    <NativeChatSessionOptionPickers
      surface={surface}
      snapshot={[
        {
          id: 'thought_level',
          label: 'Thought level',
          category: 'thought_level',
          transport: 'agent-session',
          valueSource: 'reported',
          settable: true,
          kind: {
            type: 'select',
            currentValue: 'high',
            choices: [{ value: 'high', label: 'High' }]
          }
        }
      ]}
      isWorking={false}
    />
  )
  expect(screen.getByRole('radio', { name: 'High' })).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: 'Search models' })).toBeNull()
})

function model(overrides: Partial<SessionOptionDescriptor> = {}): SessionOptionDescriptor {
  return {
    id: 'model',
    label: 'Model',
    category: 'model',
    kind: {
      type: 'select',
      currentValue: 'opus',
      choices: [
        { value: 'opus', label: 'Opus 4.8' },
        { value: 'sonnet', label: 'Sonnet 5' }
      ]
    },
    valueSource: 'applied',
    transport: 'catalog',
    settable: true,
    ...overrides
  }
}

const effort: SessionOptionDescriptor = {
  id: 'effort',
  label: 'Effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'high', label: 'High' }
    ]
  },
  valueSource: 'applied',
  transport: 'catalog',
  settable: true
}

const fast: SessionOptionDescriptor = {
  id: 'fastMode',
  label: 'Fast mode',
  category: 'mode',
  kind: { type: 'boolean', currentValue: true },
  valueSource: 'applied',
  transport: 'catalog',
  settable: true
}

afterEach(() => cleanup())

describe('NativeChatSessionOptionPickers', () => {
  it('collapses reported model groups and prevents horizontal menu scrolling', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[
          model({
            kind: {
              type: 'select',
              currentValue: 'gateway-a',
              choices: [
                { value: 'gateway-a', label: 'Gateway A', group: 'Agent Gateway' },
                { value: 'native-b', label: 'Native B', group: 'Grok' }
              ]
            }
          })
        ]}
        isWorking={false}
      />
    )

    expect(screen.getByRole('radio', { name: 'Gateway A' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agent Gateway' }))
    expect(screen.queryByRole('radio', { name: 'Gateway A' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'Native B' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agent Gateway' }))
    expect(screen.getByRole('radio', { name: 'Gateway A' })).toBeTruthy()
    expect(screen.getByTestId('session-option-menu').className).toContain('overflow-x-hidden')
  })
  it('opens the native picker requested by a structured slash command', async () => {
    const { rerender } = render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), effort]}
        isWorking={false}
        pickerRequest={null}
      />
    )

    rerender(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), effort]}
        isWorking={false}
        pickerRequest={{ id: 'model', sequence: 1 }}
      />
    )
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Model Opus 4.8' })
          .closest('[data-testid="dropdown-root"]')
          ?.getAttribute('data-open')
      ).toBe('true')
    )

    rerender(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), effort]}
        isWorking={false}
        pickerRequest={{ id: 'effort', sequence: 2 }}
      />
    )
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Effort High' })
          .closest('[data-testid="dropdown-root"]')
          ?.getAttribute('data-open')
      ).toBe('true')
    )
  })

  it('prefers collision-aware upward placement for model and option menus', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), effort]}
        isWorking={false}
      />
    )

    const menus = screen.getAllByTestId('session-option-menu')
    expect(menus).toHaveLength(2)
    for (const menu of menus) {
      expect(menu.getAttribute('data-side')).toBe('top')
      expect(menu.getAttribute('data-collision-padding')).toBe('8')
    }
  })

  it('shows the primary reasoning value, retains other menu controls, and hides an empty options pill', () => {
    const { rerender } = render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), effort, fast]}
        isWorking={false}
      />
    )
    expect(screen.getByRole('button', { name: 'Model Opus 4.8' }).textContent).toContain('Opus 4.8')
    expect(screen.getByRole('button', { name: 'Model Opus 4.8' }).textContent).not.toContain(
      'Model:'
    )
    expect(screen.getByRole('button', { name: 'Effort High' }).textContent).toContain('High')
    expect(screen.getByText('Fast mode')).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: 'Model Opus 4.8' })
        .compareDocumentPosition(screen.getByRole('button', { name: 'Effort High' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)

    rerender(
      <NativeChatSessionOptionPickers surface={surface} snapshot={[model()]} isWorking={false} />
    )
    expect(screen.queryByRole('button', { name: /Effort/ })).toBeNull()
  })

  it('names a lone unknown effort control explicitly', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[
          model(),
          { ...effort, kind: { ...effort.kind, currentValue: undefined }, valueSource: 'unknown' }
        ]}
        isWorking={false}
      />
    )

    expect(screen.getByRole('button', { name: 'Effort' }).textContent).toContain('Effort')
  })

  it('disables both picker triggers while the agent is working', () => {
    render(
      <NativeChatSessionOptionPickers surface={surface} snapshot={[model(), effort]} isWorking />
    )
    expect(
      screen
        .getByRole('button', { name: 'Model Opus 4.8' })
        .parentElement?.getAttribute('data-disabled')
    ).toBe('true')
    expect(
      screen
        .getByRole('button', { name: 'Effort High' })
        .parentElement?.getAttribute('data-disabled')
    ).toBe('true')
  })

  it('does not duplicate titles for unknown values or misname generic controls', () => {
    const { rerender } = render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[
          model({
            kind: { type: 'select', choices: [] },
            valueSource: 'unknown'
          }),
          { ...effort, kind: { ...effort.kind, currentValue: undefined }, valueSource: 'unknown' }
        ]}
        isWorking={false}
      />
    )
    expect(screen.getByRole('button', { name: 'Model' }).textContent).toContain('Model')
    expect(screen.getByRole('button', { name: 'Model' }).textContent).not.toContain('Model: Model')
    expect(screen.getByRole('button', { name: 'Effort' }).textContent).not.toContain(
      'Effort: Effort'
    )

    rerender(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model(), fast]}
        isWorking={false}
      />
    )
    expect(screen.getByRole('button', { name: 'Session options Fast' }).textContent).toContain(
      'Fast'
    )
    expect(screen.queryByRole('button', { name: /^Effort/ })).toBeNull()
  })

  // The terminal transport typed the value at the agent and has not read it back,
  // so the pill says so; the structured transport's own per-turn report is the
  // confirmation, which makes the same hedge transient noise there.
  it('hedges a dispatched value the terminal transport produced', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model({ valueSource: 'dispatched', transport: 'catalog' })]}
        isWorking={false}
      />
    )
    expect(screen.getByText('Model')).not.toBeNull()
    expect(screen.getAllByText('Sent to the agent — not confirmed').length).toBeGreaterThan(0)
  })

  it('does not hedge a dispatched value the structured transport produced', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[model({ valueSource: 'dispatched', transport: 'agent-session' })]}
        isWorking={false}
      />
    )
    expect(screen.getByText('Model')).not.toBeNull()
    expect(screen.queryByText(/not confirmed/)).toBeNull()
  })

  it.each(['catalog', 'agent-session'] as const)(
    'does not hedge a reported value on the %s transport',
    (transport) => {
      render(
        <NativeChatSessionOptionPickers
          surface={surface}
          snapshot={[model({ valueSource: 'reported', transport })]}
          isWorking={false}
        />
      )
      expect(screen.getByText('Model')).not.toBeNull()
      expect(screen.queryByText(/not confirmed/)).toBeNull()
    }
  )

  it('renders agent-picker routes as one action instead of radio choices', async () => {
    const invokeAction = vi.fn().mockResolvedValue({ snapshot: [] })
    const liveSurface = { ...surface, invokeAction }
    render(
      <NativeChatSessionOptionPickers
        surface={liveSurface}
        snapshot={[
          model({
            kind: {
              type: 'select',
              choices: [
                { value: 'gpt-5.5', label: 'GPT-5.5' },
                { value: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' }
              ]
            },
            valueSource: 'unknown',
            action: { type: 'agent-picker' }
          })
        ]}
        isWorking={false}
      />
    )
    expect(screen.getByRole('button', { name: 'Choose in agent picker…' })).not.toBeNull()
    expect(screen.queryByText('GPT-5.5')).toBeNull()
    expect(screen.queryByText('GPT-5.2 Codex')).toBeNull()
    screen.getByRole('button', { name: 'Choose in agent picker…' }).click()
    await waitFor(() => expect(invokeAction).toHaveBeenCalledWith('model'))
  })

  it('uses a Toggle action for unknown flip-only options via invokeAction', async () => {
    const invokeAction = vi.fn().mockResolvedValue({ snapshot: [] })
    const setOption = vi.fn().mockResolvedValue({ snapshot: [] })
    const liveSurface = { ...surface, setOption, invokeAction }
    render(
      <NativeChatSessionOptionPickers
        surface={liveSurface}
        snapshot={[
          model(),
          {
            ...fast,
            kind: { type: 'boolean' },
            valueSource: 'unknown',
            action: { type: 'toggle-command' }
          }
        ]}
        isWorking={false}
      />
    )
    expect(screen.getByText('Toggle fast mode')).not.toBeNull()
    expect(screen.queryByText('On')).toBeNull()
    expect(screen.queryByText('Off')).toBeNull()
    screen.getByText('Toggle fast mode').click()
    await waitFor(() => expect(invokeAction).toHaveBeenCalledWith('fastMode'))
    expect(setOption).not.toHaveBeenCalled()
  })

  it('uses On/Off radios for known boolean options without inventing a selection', async () => {
    const setOption = vi.fn().mockResolvedValue({ snapshot: [] })
    const liveSurface = { ...surface, setOption }
    const { rerender } = render(
      <NativeChatSessionOptionPickers
        surface={liveSurface}
        snapshot={[
          model(),
          {
            ...fast,
            kind: { type: 'boolean', currentValue: true },
            valueSource: 'applied',
            action: undefined
          }
        ]}
        isWorking={false}
      />
    )
    expect(screen.queryByText('Toggle fast mode')).toBeNull()
    const onRadio = screen.getByRole('radio', { name: 'On' })
    expect(onRadio.getAttribute('data-state')).toBe('checked')
    expect(onRadio.getAttribute('aria-checked')).toBe('true')
    const fastGroup = onRadio.parentElement
    expect(fastGroup?.getAttribute('data-radio-value')).toBe('on')
    expect(fastGroup?.getAttribute('data-on-value-change')).toBe('1')
    screen.getByRole('radio', { name: 'Off' }).click()
    await waitFor(() => expect(setOption).toHaveBeenCalledWith('fastMode', false))

    setOption.mockClear()
    rerender(
      <NativeChatSessionOptionPickers
        surface={liveSurface}
        snapshot={[
          model(),
          {
            id: 'thinking',
            label: 'Thinking',
            category: 'mode',
            kind: { type: 'boolean' },
            valueSource: 'unknown',
            transport: 'catalog',
            settable: true
          }
        ]}
        isWorking={false}
      />
    )
    // Unknown composed boolean: hint + radios present, nothing pre-selected.
    expect(screen.getByText('Current value unknown — pick On or Off')).not.toBeNull()
    const thinkingGroup = screen.getByRole('radio', { name: 'On' }).parentElement
    expect(thinkingGroup?.getAttribute('data-radio-value')).toBe('')
    screen.getByRole('radio', { name: 'Off' }).click()
    await waitFor(() => expect(setOption).toHaveBeenCalledWith('thinking', false))
  })

  it('tooltips a dispatched option pill with the category alone', () => {
    render(
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={[
          model(),
          {
            id: 'thinking',
            label: 'Thinking',
            category: 'mode',
            kind: { type: 'boolean', currentValue: true },
            valueSource: 'dispatched',
            transport: 'catalog',
            settable: true
          }
        ]}
        isWorking={false}
      />
    )
    expect(screen.getAllByText('Thinking').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Sent to the agent — not confirmed').length).toBeGreaterThan(0)
  })
})
