// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { NativeChatToolRun } from './NativeChatToolRun'

afterEach(cleanup)

describe('native chat browser run', () => {
  it('says the agent used the browser and offers Show', () => {
    render(
      <NativeChatToolRun
        blocks={[
          {
            type: 'tool-call',
            name: 'bash',
            input: { command: 'orca goto https://example.com' },
            state: 'completed'
          },
          {
            type: 'tool-call',
            name: 'bash',
            input: { command: 'orca screenshot' },
            state: 'completed'
          }
        ]}
        expandSignal={false}
      />
    )

    expect(screen.getByRole('button', { name: /Used the browser 2 times/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show the browser page' })).toHaveTextContent('Show')
  })

  it('says the agent is using the browser while a call runs', () => {
    render(
      <NativeChatToolRun
        blocks={[
          {
            type: 'tool-call',
            name: 'bash',
            input: { command: 'orca click #go' },
            state: 'running'
          }
        ]}
        expandSignal={false}
      />
    )

    expect(screen.getByText('Using the browser')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show the browser page' })).toBeInTheDocument()
  })
})
