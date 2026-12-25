import { describe, expect, it } from 'vitest'

import type { ContextReport } from '../shared/context-protocol.js'
import { contextPanelModel, formatShare, formatSize } from './context-panel-model.js'

const report = (over: Partial<ContextReport> = {}): ContextReport => ({
	detail: 'summary',
	measuredBy: 'provider',
	windowTokens: 1_000_000,
	totalTokens: 77_700,
	percentage: 8,
	autoCompact: { enabled: true, bufferTokens: 33_000, thresholdTokens: 967_000 },
	categories: [
		{ id: 'system-prompt', name: 'System prompt', tokens: 10_700, kind: 'used' },
		{ id: 'system-tools', name: 'System tools', tokens: 28_200, kind: 'used' },
		{ id: 'mcp-tools', name: 'MCP tools', tokens: 14_100, kind: 'used' },
		{ id: 'skills', name: 'Skills', tokens: 5_100, kind: 'used' },
		{ id: 'messages', name: 'Messages', tokens: 19_600, kind: 'used' },
		{ id: 'deferred-mcp-tools', name: 'MCP tools (deferred)', tokens: 61_500, kind: 'deferred' },
		{ id: 'deferred-tools', name: 'System tools (deferred)', tokens: 25_300, kind: 'deferred' },
		{ id: 'buffer', name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' },
		{ id: 'free', name: 'Free space', tokens: 889_300, kind: 'free' },
	],
	approximate: false,
	...over,
})

describe('sizes and shares', () => {
	it('writes sizes with one decimal at most', () => {
		expect(formatSize(412)).toBe('412')
		expect(formatSize(19_600)).toBe('19.6k')
		expect(formatSize(889_300)).toBe('889.3k')
		expect(formatSize(33_000)).toBe('33k')
		expect(formatSize(1_000_000)).toBe('1M')
		expect(formatSize(999_990)).toBe('1M')
		expect(formatSize(0)).toBe('0')
	})

	it('writes shares: a decimal under 10%, whole above, and a sliver as under 0.1%', () => {
		expect(formatShare(28_200, 1_000_000)).toBe('2.8%')
		expect(formatShare(889_300, 1_000_000)).toBe('89%')
		expect(formatShare(10, 1_000_000)).toBe('<0.1%')
		expect(formatShare(0, 1_000_000)).toBe('0%')
	})
})

describe('the panel for a measured conversation', () => {
	const model = contextPanelModel({ report: report() })

	it('says percent and size in plain words', () => {
		expect(model.headline).toBe('8% used')
		expect(model.size).toBe('77.7k / 1M')
		expect(model.tag?.text).toBe('Exact total')
		expect(model.sentence).toBe('About 889.3k left before Namzu shortens this conversation.')
	})

	it('draws the sentence only while shortening or past the window, else it is hover text', () => {
		expect(model.showSentence).toBe(false)
		expect(model.estimated).toBe(false)
		const near = contextPanelModel({
			report: report({ windowTokens: 200_000, totalTokens: 164_000 }),
		})
		expect(near.showSentence).toBe(false)
		expect(contextPanelModel({ report: report(), compacting: true }).showSentence).toBe(true)
		const past = contextPanelModel({
			report: report({
				windowTokens: 50_000,
				autoCompact: { enabled: false, bufferTokens: 3_000 },
			}),
		})
		expect(past.showSentence).toBe(true)
		expect(past.sentence).toBe('This conversation is past what Namzu can read at once.')
	})

	it('splits the share used from its words for the head line', () => {
		expect(model.share).toEqual({ about: false, percent: '8%' })
	})

	it('lists used rows biggest first, with plain names', () => {
		expect(model.used.map((row) => row.name)).toEqual([
			'Built-in tools',
			'Messages',
			// One name for them (.changeset/connectors-one-place-desktop.md).
			'Connector tools',
			'Namzu’s instructions',
			'Skills',
		])
		expect(model.used[0]).toMatchObject({ size: '28.2k', share: '2.8%' })
	})

	it('shows the tools that load only when needed with a dash, not a share', () => {
		expect(model.deferred.map((row) => [row.name, row.size, row.share])).toEqual([
			['More connector tools', '61.5k', '-'],
			['More built-in tools', '25.3k', '-'],
		])
		expect(model.deferredNote).toContain('Namzu loads them if it needs them')
	})

	it('keeps the reserve and the free space apart from the used rows', () => {
		expect(model.reserve.map((row) => [row.name, row.size])).toEqual([
			['Kept free for the next answer', '33k'],
			['Free space', '889.3k'],
		])
	})

	it('draws a bar of the used rows then the reserve, the rest being the track', () => {
		expect(model.bar.segments.map((segment) => segment.kind)).toEqual([
			'used',
			'used',
			'used',
			'used',
			'used',
			'reserve',
		])
		const sum = model.bar.segments.reduce((n, segment) => n + segment.width, 0)
		expect(sum).toBeCloseTo(11.07, 1)
		expect(model.bar.label).toContain('8% used')
	})

	it('says the total comes from the AI service', () => {
		expect(model.footnote).toContain('comes from your AI service')
	})

	it('never says token in a label, a sentence or a tag', () => {
		const words = [
			model.headline,
			model.size,
			model.sentence,
			model.tag?.text ?? '',
			model.tag?.title ?? '',
			model.bar.label,
			model.deferredNote ?? '',
			...[...model.used, ...model.deferred, ...model.reserve].map((row) => row.name),
		]
		for (const word of words) expect(word.toLowerCase()).not.toContain('token')
	})
})

describe('an estimate', () => {
	it('says about, tags it as an estimate and warns near the end', () => {
		const model = contextPanelModel({
			report: report({
				measuredBy: 'estimate',
				approximate: true,
				windowTokens: 200_000,
				totalTokens: 182_000,
				autoCompact: { enabled: true, bufferTokens: 33_000, thresholdTokens: 167_000 },
			}),
		})
		expect(model.headline).toBe('about 91% used')
		expect(model.size).toBe('~182k / 200k')
		expect(model.estimated).toBe(true)
		expect(model.tag?.text).toBe('Estimate')
		expect(model.sentence).toBe('Namzu will shorten this conversation soon.')
		expect(model.tone).toBe('full')
		expect(model.footnote).toContain('may be off by a few percent')
	})

	it('says nothing about who counted when the engine did not say', () => {
		const { measuredBy: _gone, ...rest } = report()
		expect(contextPanelModel({ report: rest }).tag).toBeUndefined()
	})

	it('says the sizes are out of date after a shortening', () => {
		const model = contextPanelModel({
			report: report({ sizeOutOfDate: true, measuredBy: 'estimate', approximate: true }),
		})
		expect(model.footnote).toContain('out of date until your next message')
		expect(model.tag?.text).toBe('Estimate')
	})

	it('says a figure read back from the log is from the last reply, with the provider count kept', () => {
		const model = contextPanelModel({
			report: report({ stored: 'record', measuredBy: 'provider', approximate: true }),
		})
		expect(model.footnote).toBe(
			'From the last reply. Namzu counts again, with the full breakdown, after your next message.',
		)
		expect(model.tag?.text).toBe('Last count')
	})

	it('does not call a whole stored count "Messages"', () => {
		const stored = contextPanelModel({
			report: report({
				stored: 'record',
				measuredBy: 'provider',
				approximate: true,
				categories: [
					{ id: 'messages', name: 'Messages', tokens: 14_000, kind: 'used' },
					{ id: 'free', name: 'Free space', tokens: 86_000, kind: 'free' },
				],
			}),
		})
		expect(stored.used.map((row) => row.name)).toEqual(['Used so far'])
		expect(stored.used[0]?.title).toContain('instructions')
		expect(stored.bar.segments[0]?.name).toBe('Used so far')
		// A live breakdown keeps the name.
		expect(contextPanelModel({ report: report() }).used.map((row) => row.name)).toContain(
			'Messages',
		)
	})

	it('says an out-of-date stored count is out of date, not from the last reply', () => {
		for (const measuredBy of ['provider', 'estimate'] as const) {
			const model = contextPanelModel({
				report: report({ stored: 'record', sizeOutOfDate: true, measuredBy, approximate: true }),
			})
			expect(model.footnote).toContain('out of date until your next message')
			expect(model.footnote).not.toContain('From the last reply')
			expect(model.tag?.text).toBe('Estimate')
		}
	})

	it('does not call an estimate kept in the log a count from the AI service', () => {
		const model = contextPanelModel({
			report: report({ stored: 'record', measuredBy: 'estimate', approximate: true }),
		})
		expect(model.footnote).not.toBe(
			'From the last reply. Namzu counts again, with the full breakdown, after your next message.',
		)
		expect(model.footnote).toContain('estimate')
	})

	it('says a figure guessed from the stored messages is estimated', () => {
		const model = contextPanelModel({
			report: report({ stored: 'estimate', measuredBy: 'estimate', approximate: true }),
		})
		expect(model.footnote).toBe(
			'Estimated from this conversation. Namzu counts it exactly after your next message.',
		)
		expect(model.tag?.text).toBe('Estimate')
	})

	it('says it is shortening while it runs', () => {
		expect(contextPanelModel({ report: report(), compacting: true }).sentence).toBe(
			'Namzu is shortening this conversation…',
		)
	})
})

describe('lists', () => {
	const lists = {
		mcpTools: [
			{ name: 'create_issue', server: 'github', tokens: 212 },
			{ name: 'list_pull_requests', server: 'github', tokens: 198 },
			{ name: 'read', server: 'files', tokens: 90 },
		],
		deferredTools: [
			{ name: 'search', server: 'files', tokens: 300 },
			{ name: 'notebook_edit', tokens: 900 },
		],
		skills: [
			{ name: 'a', source: 'user', tokens: 10 },
			{ name: 'b', source: 'project', tokens: 40 },
		],
		agents: [{ name: 'reviewer', source: 'project', tokens: 85 }],
		memoryFiles: [{ label: 'AGENTS.md', tokens: 2_600 }],
	}
	const categories = [
		{ id: 'skills', name: 'Skills', tokens: 50, kind: 'used' as const },
		{ id: 'agents', name: 'Custom agents', tokens: 85, kind: 'used' as const },
		{ id: 'memory', name: 'Memory files', tokens: 2_600, kind: 'used' as const },
		{ id: 'mcp-tools', name: 'MCP tools', tokens: 500, kind: 'used' as const },
	]

	it('folds them in one order, with how many each holds', () => {
		const model = contextPanelModel({ report: report({ lists }) })
		expect(model.lists.map((list) => [list.name, list.count])).toEqual([
			['Connector tools', 3],
			['Project notes', 1],
			['Custom agents', 1],
			['Skills', 2],
			['More connector tools', 1],
		])
	})

	it('groups connector tools by server, loaded apart from those that load when needed', () => {
		const model = contextPanelModel({ report: report({ lists }) })
		const tools = model.lists[0]
		expect(tools?.servers?.map((server) => [server.name, server.count])).toEqual([
			['github', 2],
			['files', 1],
		])
		const later = model.lists.at(-1)
		expect(later?.servers?.map((server) => server.name)).toEqual(['files'])
		// A built-in tool that loads when needed has no list.
		expect(later?.servers?.[0]?.tools.map((item) => [item.name, item.note])).toEqual([
			['search', 'loads when needed'],
		])
	})

	it('puts items biggest first', () => {
		const model = contextPanelModel({ report: report({ lists }) })
		const skills = model.lists.find((list) => list.id === 'skills')
		expect(skills?.items?.map((item) => item.name)).toEqual(['b', 'a'])
	})

	it('lets the rows of skills, notes and agents open their list', () => {
		const model = contextPanelModel({ report: report({ lists, categories }) })
		expect(model.used.map((row) => [row.id, row.opens, row.title.startsWith('View')])).toEqual([
			['memory', 'memory', true],
			['mcp-tools', undefined, false],
			['agents', 'agents', true],
			['skills', 'skills', true],
		])
		expect(model.used.find((row) => row.id === 'memory')?.title).toBe('View project notes')
	})

	it('draws no list with nothing in it, and its row opens nothing', () => {
		const model = contextPanelModel({
			report: report({ categories, lists: { ...lists, agents: [] } }),
		})
		expect(model.lists.map((list) => list.id)).not.toContain('agents')
		expect(model.used.find((row) => row.id === 'agents')?.opens).toBeUndefined()
	})

	it('keeps lists from an earlier full answer when a short one has none', () => {
		const model = contextPanelModel({ report: report(), lists })
		expect(model.lists).toHaveLength(5)
	})

	it('shows no list before the lists are read', () => {
		const model = contextPanelModel({ report: report() })
		expect(model.lists).toEqual([])
		expect(model.used.every((row) => row.opens === undefined)).toBe(true)
	})
})

describe('a window with no reserve and an overflowing conversation', () => {
	it('lets the bar be the conversation when it no longer fits', () => {
		const model = contextPanelModel({
			report: report({
				windowTokens: 100,
				totalTokens: 150,
				categories: [{ id: 'messages', name: 'Messages', tokens: 150, kind: 'used' }],
				autoCompact: { enabled: false, bufferTokens: 0 },
			}),
		})
		expect(model.bar.segments[0]?.width).toBeCloseTo(100)
		expect(model.sentence).toBe('This conversation is past what Namzu can read at once.')
	})
})

describe('the "Summarise at" row', () => {
	const setting = (
		choice: 'auto' | number,
		over: Partial<ContextReport> = {},
		sizes = [1_000_000, 500_000, 400_000, 300_000],
	) =>
		contextPanelModel({
			report: report({
				autoCompact: {
					enabled: true,
					bufferTokens: 33_000,
					thresholdTokens: 967_000,
					setting: { choice, autoTokens: 1_000_000, sizes, provider: 'p', model: 'm' },
				},
				...over,
			}),
		}).setting
	const passed = (value: ReturnType<typeof setting>) =>
		value?.choices.filter((choice) => choice.passed).map((choice) => choice.label)

	it('offers Auto first with the sizes under it, largest first', () => {
		const row = setting('auto')
		expect(row?.label).toBe('Auto (1M)')
		expect(row?.choices.map((choice) => choice.label)).toEqual([
			'Auto (1M)',
			'1M',
			'500k',
			'400k',
			'300k',
		])
		expect(row?.selected).toBe('auto')
		expect(row?.model).toBe('m')
	})

	it('recommends Auto only on a window above 200k', () => {
		expect(setting('auto')?.choices[0]?.recommended).toBe(true)
		expect(setting(150_000, { windowTokens: 200_000 })?.choices[0]?.recommended).toBeUndefined()
	})

	it('lists a saved size that is none of the fixed ones, once', () => {
		const row = setting(350_000)
		expect(row?.label).toBe('350k')
		expect(row?.choices.map((choice) => choice.value)).toEqual([
			'auto',
			1_000_000,
			500_000,
			400_000,
			350_000,
			300_000,
		])
	})

	it('greys a size once what is used is within 50,000 of it, never the current one', () => {
		expect(passed(setting('auto', { totalTokens: 249_999 }))).toEqual([])
		expect(passed(setting('auto', { totalTokens: 250_000 }))).toEqual(['300k'])
		expect(passed(setting(400_000, { totalTokens: 368_000 }))).toEqual(['300k'])
		// With a size saved, Auto is judged by the same test on its own size.
		expect(passed(setting(1_000_000, { totalTokens: 960_000 }))).toEqual([
			'Auto (1M)',
			'500k',
			'400k',
			'300k',
		])
		expect(passed(setting('auto', { totalTokens: 960_000 }))).not.toContain('Auto (1M)')
	})

	it('is absent when the next message goes to another model, or Auto picks one', () => {
		const offered = report({
			autoCompact: {
				enabled: true,
				bufferTokens: 33_000,
				setting: { choice: 'auto', autoTokens: 1_000_000, sizes: [], provider: 'p', model: 'm' },
			},
		})
		const at = (route: { provider: string; model: string } | null) =>
			contextPanelModel({ report: offered, route }).setting
		expect(at({ provider: 'p', model: 'm' })).toBeDefined()
		expect(at({ provider: 'p', model: 'm[1m]' })).toBeDefined()
		expect(at({ provider: 'p', model: 'other' })).toBeUndefined()
		expect(at({ provider: 'q', model: 'm' })).toBeUndefined()
		expect(at(null)).toBeUndefined()
	})

	it('is absent without a setting and while a summary runs', () => {
		expect(contextPanelModel({ report: report() }).setting).toBeUndefined()
		const source = report({
			autoCompact: {
				enabled: true,
				bufferTokens: 33_000,
				setting: { choice: 'auto', autoTokens: 1_000_000, sizes: [], provider: 'p', model: 'm' },
			},
		})
		expect(contextPanelModel({ report: source, compacting: true }).setting).toBeUndefined()
	})
})

describe('the "Summarise now" row', () => {
	const row = (totalTokens: number, autoCompact?: ContextReport['autoCompact']) =>
		contextPanelModel({
			report: report({
				windowTokens: 400_000,
				totalTokens,
				autoCompact: autoCompact ?? {
					enabled: true,
					bufferTokens: 33_000,
					thresholdTokens: 367_000,
				},
			}),
		}).summarise

	it('appears from half the window', () => {
		expect(row(196_000)).toBeUndefined()
		expect(row(199_999)).toBeUndefined()
		expect(row(200_000)).toEqual({ hint: '160k until Namzu summarises' })
	})

	it('names no figure under 30,000 left, and else rounds down to two figures', () => {
		expect(row(337_000)).toEqual({ hint: '30k until Namzu summarises' })
		expect(row(337_001)).toEqual({ hint: 'Summarises soon' })
		expect(row(368_000)).toEqual({ hint: 'Summarises soon' })
		const big = contextPanelModel({
			report: report({
				windowTokens: 1_000_000,
				totalTokens: 500_600,
				autoCompact: { enabled: true, bufferTokens: 33_000, thresholdTokens: 767_000 },
			}),
		}).summarise
		expect(big).toEqual({ hint: '260k until Namzu summarises' })
	})

	it('is the button alone when automatic summarising is off', () => {
		expect(row(300_000, { enabled: false, bufferTokens: 3_000 })).toEqual({})
	})

	it('is absent while a summary runs', () => {
		expect(
			contextPanelModel({ report: report({ totalTokens: 900_000 }), compacting: true }).summarise,
		).toBeUndefined()
	})
})
