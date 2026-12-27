import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CustomizePage } from './customize-page.js'
import type { PluginFilter } from './plugins-view-model.js'

// A menu's entries are in its open popup, which a server render leaves out: they are listed here.
vi.mock('./customize-parts.js', async (original) => {
	const actual = await original<typeof import('./customize-parts.js')>()
	return {
		...actual,
		MenuPopup: ({ label, items }: ComponentProps<typeof actual.MenuPopup>) =>
			createElement(
				'ul',
				{ 'data-menu': label },
				items.map((item) => createElement('li', { key: item.label }, item.label)),
			),
	}
})

const none = () => {}
/** The entries of the page's Add menu under one chip. */
function addMenu(filter: PluginFilter): string[] | undefined {
	const api = {
		extensionsAddFromFile: vi.fn(),
		userMcpServers: vi.fn(),
		saveUserMcpServer: vi.fn(),
		removeUserMcpServer: vi.fn(),
		userMcpServer: vi.fn(),
	}
	const html = renderToStaticMarkup(
		createElement(CustomizePage, {
			api,
			filter,
			onFilterChange: none,
			onLoadPlugins: none,
			onChooseSpace: none,
			onCreateSkill: none,
			onTryInChat: none,
			onRecordScreen: none,
			disabled: false,
			loading: false,
			scope: 'project',
		} as unknown as ComponentProps<typeof CustomizePage>),
	)
	const list = html.match(/<ul data-menu="Add">(.*?)<\/ul>/)?.[1]
	return list === undefined
		? undefined
		: [...list.matchAll(/<li>(.*?)<\/li>/g)].map((entry) => entry[1] ?? '')
}

describe('the Add menu of the Plugins page', () => {
	const plugins = ['Create plugin with Namzu']
	const skills = ['Create skill with Namzu', 'Record your screen']
	const connectors = ['Add connector']
	const extensions = ['Add extension from file…']

	it.each([
		['plugins', plugins],
		['skills', skills],
		['connectors', connectors],
		['extensions', extensions],
	] as const)('offers only its own kind under the %s chip', (filter, entries) => {
		expect(addMenu(filter)).toEqual(entries)
	})

	it('offers every kind in turn under All', () => {
		expect(addMenu('all')).toEqual([...plugins, ...skills, ...connectors, ...extensions])
	})
})
