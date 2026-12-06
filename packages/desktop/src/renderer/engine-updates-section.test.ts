import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EngineUpdateItem } from '../shared/engine-update-protocol.js'
import { EngineUpdateRows } from './engine-updates-section.js'
import { EngineUpdatesContext } from './use-engine-updates.js'

const missing = (over: Partial<EngineUpdateItem> = {}): EngineUpdateItem => ({
	id: 'codex-cli',
	name: 'Codex CLI',
	package: '@openai/codex',
	method: 'unknown',
	status: 'unknown',
	missing: true,
	runnable: false,
	...over,
})

function page(item: EngineUpdateItem): string {
	return renderToStaticMarkup(
		createElement(
			EngineUpdatesContext.Provider,
			{
				value: {
					state: { items: [item], checking: false },
					check: vi.fn(),
					update: vi.fn(),
					install: vi.fn(),
					openUpdates: vi.fn(),
					registerOpenUpdates: () => () => undefined,
				},
			},
			createElement(EngineUpdateRows, { target: { groupId: 'g' } }),
		),
	)
}

describe('a program that is not installed', () => {
	it('offers Install and Check again, and prints no command by default', () => {
		const html = page(missing())
		expect(html).toContain('aria-label="Install Codex CLI"')
		expect(html).toContain('Check again')
		expect(html).not.toMatch(/npm install|install -g|curl |Copy/u)
		expect(html).not.toContain('Show the command')
	})
	it('shows progress while it installs, and no second Install button', () => {
		const html = page(missing({ installing: true, status: 'updating' }))
		expect(html).toContain('Installing…')
		expect(html).not.toContain('aria-label="Install Codex CLI"')
	})
	it('shows a plain reason and a way to try again after a failure', () => {
		const html = page(
			missing({ status: 'failed', error: 'Codex CLI could not be installed: no network.' }),
		)
		expect(html).toContain('Install failed')
		expect(html).toContain('no network')
		expect(html).toContain('Try again')
	})
})
