/**
 * Refs that survive: a ref names a control, and when the window has moved on
 * the control is found again by its evidence (id, place, role and name)
 * before anything is sent. One fit is the control, several are
 * AMBIGUOUS_TARGET, none is STALE_REF. Large windows come back as an outline
 * whose regions open one at a time.
 */
import type { UiElement, UiSnapshot } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { CuaDriverAdapter, type CuaDriverAdapterOptions } from '../adapters/cua-driver/adapter.js'
import { type UiEvidence, locate, toUiTree } from '../adapters/cua-driver/ui-tree.js'
import {
	type FakeServerScript,
	type ToolCall,
	fakeSpawner,
	toolResult,
} from './fake-mcp-process.js'

interface Node {
	role: string
	label?: string
	id?: string
	actions?: string[]
	value?: string
	focused?: boolean
	children?: Node[]
}

/** A window the test edits between reads. Tokens die with the next read, as the driver's do. */
function window(
	root: Node,
	options: {
		app?: string
		sparseFirst?: boolean
		effect?: string
		onClick?: () => void
		/** Answers a click that carries no delivery mode (the background one) instead of performing it. */
		refuseBackgroundClick?: () => unknown
		onTool?: (call: ToolCall) => void
		/** Answers a call itself (an error, say) instead of the default success; undefined leaves it to the default. */
		answer?: (call: ToolCall) => unknown
		foreground?: CuaDriverAdapterOptions['foreground']
		a11y?: CuaDriverAdapterOptions['a11y']
		selectedText?: string
		settle?: (ms: number) => Promise<void>
	} = {},
) {
	const state = {
		root,
		reads: 0,
		clock: 0,
		closed: false,
		extraWindow: false,
		pid: 7,
		queryRoot: undefined as Node | undefined,
		queries: [] as unknown[],
	}
	const calls: ToolCall[] = []
	const clicks: { token: string; read: number }[] = []
	let latestRead = 0
	const render = (root?: Node): Record<string, unknown> => {
		state.reads += 1
		latestRead = state.reads
		const elements: Record<string, unknown>[] = []
		const lines: string[] = []
		let index = 0
		const walk = (node: Node, depth: number, parent: number | undefined): void => {
			const label = node.label ?? ''
			const actionable = (node.actions ?? []).length > 0
			const attrs = [
				...(node.id ? [`id=${node.id}`] : []),
				...(actionable ? [`actions=[${(node.actions ?? []).join(',')}]`] : []),
			]
			const attrText = attrs.length ? ` [${attrs.join(' ')}]` : ''
			const head = `${node.role}${label ? ` "${label}"` : ''}${attrText}`
			let mine: number | undefined
			if (actionable) {
				mine = index++
				elements.push({
					element_index: mine,
					element_token: `s${state.reads}:${mine}`,
					role: node.role,
					label,
					...(node.value !== undefined ? { value: node.value } : {}),
					enabled: true,
					...(node.focused ? { focused: true } : {}),
					actions: node.actions,
					...(parent !== undefined ? { parent_index: parent } : {}),
				})
				lines.push(`${'  '.repeat(depth)}- [${mine}] ${head}`)
			} else {
				lines.push(`${'  '.repeat(depth)}- ${head}`)
			}
			for (const child of node.children ?? []) walk(child, depth + 1, mine ?? parent)
		}
		const sparse = options.sparseFirst === true && state.reads === 1
		walk(
			sparse ? { role: 'Window', label: 'Page', children: [] } : (root ?? state.root),
			0,
			undefined,
		)
		return {
			window_title: 'Page',
			app_name: options.app ?? 'page.exe',
			pid: state.pid,
			elements,
			...(options.selectedText !== undefined ? { selected_text: options.selectedText } : {}),
			tree_markdown: lines.join('\n'),
		}
	}
	const script: FakeServerScript = {
		tool: (call) => {
			calls.push(call)
			switch (call.name) {
				case 'list_windows':
					return toolResult({
						windows: state.closed
							? []
							: [
									{
										window_id: 100,
										pid: state.pid,
										app_name: options.app ?? 'page.exe',
										title: 'Page',
										bounds: { x: 0, y: 0, width: 800, height: 600 },
										z_index: 1,
									},
									...(state.extraWindow
										? [
												{
													window_id: 200,
													pid: state.pid,
													app_name: options.app ?? 'page.exe',
													title: 'Open',
													bounds: { x: 10, y: 10, width: 300, height: 200 },
													z_index: 2,
												},
											]
										: []),
								],
					})
				case 'get_window_state': {
					state.queries.push(call.arguments)
					if (state.closed)
						return {
							result: {
								isError: true,
								content: [{ type: 'text', text: 'no such window' }],
							},
						}
					return toolResult(
						render(call.arguments.query !== undefined ? state.queryRoot : undefined),
					)
				}
				case 'click': {
					const token = String(call.arguments.element_token)
					if (!token.startsWith(`s${latestRead}:`))
						return {
							result: {
								isError: true,
								content: [
									{
										type: 'text',
										text: 'element_token is stale; call get_window_state again',
									},
								],
								structuredContent: {
									status: 'refused',
									refusal: {
										code: 'stale_element_token',
										message: 'element_token is stale',
									},
								},
							},
						}
					if (call.arguments.delivery_mode === undefined && options.refuseBackgroundClick)
						return options.refuseBackgroundClick() as never
					clicks.push({ token, read: latestRead })
					options.onClick?.()
					return toolResult({
						effect: options.effect ?? 'unverifiable',
						route: 'accessibility',
					})
				}
				default: {
					options.onTool?.(call)
					const answered = options.answer?.(call)
					if (answered !== undefined) return answered as never
					return toolResult({ effect: 'unverifiable', route: 'accessibility' })
				}
			}
		},
	}
	const spawner = fakeSpawner(script)
	const adapter = new CuaDriverAdapter({
		executable: '/cache/cua-driver.exe',
		env: {},
		spawnProcess: spawner.spawnProcess,
		requestTimeoutMs: 1_000,
		startTimeoutMs: 1_000,
		settle: options.settle ?? (async () => undefined),
		now: () => state.clock,
		...(options.foreground ? { foreground: options.foreground } : {}),
		...(options.a11y ? { a11y: options.a11y } : {}),
	})
	return { adapter, state, calls, clicks, externalRead: () => render() }
}

function find(snapshot: UiSnapshot, role: string, name: string): UiElement {
	const stack = [snapshot.root]
	while (stack.length > 0) {
		const element = stack.pop() as UiElement
		if (element.role === role && element.name === name) return element
		stack.push(...(element.children ?? []))
	}
	throw new Error(`no ${role} ${name}`)
}

const button = (label: string, id?: string): Node => ({
	role: 'Button',
	label,
	...(id ? { id } : {}),
	actions: ['invoke'],
})

const page = (...children: Node[]): Node => ({
	role: 'Window',
	label: 'Page',
	children,
})

describe('locate', () => {
	const tree = toUiTree({
		elements: [
			{
				element_index: 0,
				element_token: 't0',
				role: 'Button',
				label: 'OK',
				actions: ['invoke'],
			},
			{
				element_index: 1,
				element_token: 't1',
				role: 'Button',
				label: 'OK',
				actions: ['invoke'],
			},
			{
				element_index: 2,
				element_token: 't2',
				role: 'Button',
				label: 'Save',
				actions: ['invoke'],
			},
		],
		tree_markdown: [
			'- Window "W"',
			'  - Group "A"',
			'    - [0] Button "OK" [actions=[invoke]]',
			'  - Group "B"',
			'    - [1] Button "OK" [actions=[invoke]]',
			'  - [2] Button "Save" [id=save actions=[invoke]]',
			'  - Text "Status"',
		].join('\n'),
	})
	const ev = (over: Partial<UiEvidence>): UiEvidence => ({
		role: 'Button',
		name: 'OK',
		path: [],
		...over,
	})

	it('finds a control by its id when the id and name still say the same thing', () => {
		const found = locate(ev({ name: 'Save', automationId: 'save', path: [9, 9] }), tree, {
			actionable: true,
		})
		expect(found).toMatchObject({ kind: 'found', node: { token: 't2' } })
	})

	it('does not accept the same id under another name', () => {
		expect(
			locate(ev({ name: 'Delete', automationId: 'save' }), tree, {
				actionable: true,
			}),
		).toEqual({
			kind: 'gone',
		})
	})

	it('settles a name shared by two controls by the stored path, and never guesses without it', () => {
		const second = tree.nodes.find((n) => n.token === 't1')
		expect(locate(ev({ path: second?.path ?? [] }), tree, { actionable: true })).toMatchObject({
			kind: 'found',
			node: { token: 't1' },
		})
		expect(locate(ev({ path: [5, 5] }), tree, { actionable: true })).toMatchObject({
			kind: 'ambiguous',
			count: 2,
			reason: 'tie',
		})
	})

	it('reports a control that is gone, and one that can no longer be acted on', () => {
		expect(locate(ev({ name: 'Nope' }), tree, { actionable: true })).toEqual({
			kind: 'gone',
		})
		expect(locate(ev({ role: 'Text', name: 'Status' }), tree, { actionable: true })).toEqual({
			kind: 'gone',
		})
		expect(locate(ev({ role: 'Text', name: 'Status' }), tree, { actionable: false })).toMatchObject(
			{
				kind: 'found',
			},
		)
	})
})

describe('a ref that outlives its read', () => {
	it('is found again where it moved, and the click carries the new handle', async () => {
		const w = window(page(button('Save'), button('Cancel')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const cancel = find(snapshot, 'Button', 'Cancel').ref
		// A banner is inserted above: every path shifts.
		w.state.root = page(
			{ role: 'Group', label: 'Banner', children: [button('Dismiss')] },
			button('Save'),
			button('Cancel'),
		)
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(cancel, 'invoke')
		expect(result).toMatchObject({ ok: true })
		// The window was read again, then the click used the handle of that read.
		expect(w.clicks).toHaveLength(1)
		expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:2`)
		await w.adapter.dispose()
	})

	it('answers AMBIGUOUS_TARGET and sends nothing when several controls fit', async () => {
		const w = window(
			page(button('OK'), {
				role: 'Group',
				label: 'Dialog',
				children: [button('Retry')],
			}),
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const ok = find(snapshot, 'Button', 'OK').ref
		w.state.root = page(
			{ role: 'Group', label: 'One', children: [button('OK')] },
			{ role: 'Group', label: 'Two', children: [button('OK')] },
		)
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(ok, 'invoke')
		expect(result).toMatchObject({
			ok: false,
			code: 'AMBIGUOUS_TARGET',
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(w.clicks).toHaveLength(0)
		await w.adapter.dispose()
	})

	it('answers STALE_REF and sends nothing when the control is gone', async () => {
		const w = window(page(button('Save'), button('Cancel')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const cancel = find(snapshot, 'Button', 'Cancel').ref
		w.state.root = page(button('Save'))
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(cancel, 'invoke')
		expect(result).toMatchObject({
			ok: false,
			code: 'STALE_REF',
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(result.detail).toContain('Button "Cancel"')
		expect(w.clicks).toHaveLength(0)
		await w.adapter.dispose()
	})

	it('answers STALE_REF when the window has closed', async () => {
		const w = window(page(button('Save')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const save = find(snapshot, 'Button', 'Save').ref
		w.state.closed = true
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(save, 'invoke')
		expect(result).toMatchObject({
			ok: false,
			code: 'STALE_REF',
			delivery: 'not_delivered',
		})
		expect(result.detail).toContain('closed')
		await w.adapter.dispose()
	})

	it('is not read again while the read is fresh, and is read again once it is not', async () => {
		// A confirmed click needs no read afterwards, so the reads counted are those before the click:
		// the two that watch the window, and the one that finds the control again once its read is old.
		const w = window(page(button('Save')), { effect: 'confirmed' })
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const save = find(snapshot, 'Button', 'Save').ref
		const reads = w.state.reads
		w.state.clock = 2_000
		await w.adapter.uiAct(save, 'invoke')
		expect(w.clicks[0]?.read).toBe(reads + 2)
		w.state.clock = 9_000
		await w.adapter.uiAct(save, 'invoke')
		expect(w.clicks[1]?.read).toBe(reads + 2 + 1 + 2)
		expect(w.clicks).toHaveLength(2)
		await w.adapter.dispose()
	})

	it('checks again right before the write: a handle another read replaced is refused, found again, and used once', async () => {
		const w = window(page(button('Save'), button('Cancel')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const save = find(snapshot, 'Button', 'Save').ref
		// Something else read the window after the snapshot: its handles are dead.
		w.externalRead()
		const result = await w.adapter.uiAct(save, 'invoke')
		expect(result).toMatchObject({ ok: true })
		expect(w.clicks).toHaveLength(1)
		expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:0`)
		await w.adapter.dispose()
	})

	it('keeps the ref the same in every snapshot of a control that did not move', async () => {
		const w = window(page(button('Save', 'save'), button('Cancel')))
		const first = await w.adapter.uiSnapshot('0x64')
		const second = await w.adapter.uiSnapshot('0x64')
		expect(find(second, 'Button', 'Save').ref).toBe(find(first, 'Button', 'Save').ref)
		expect(find(second, 'Button', 'Cancel').ref).toBe(find(first, 'Button', 'Cancel').ref)
		await w.adapter.dispose()
	})
})

describe('large windows', () => {
	const rows = (n: number): Node[] =>
		Array.from({ length: n }, (_, i) => ({
			role: 'ListItem',
			label: `Row ${i}`,
			actions: ['select'],
		}))
	const big = (): Node =>
		page(
			button('Search', 'search'),
			{ role: 'List', label: 'Results', children: rows(500) },
			{ role: 'Group', label: 'Footer', children: [button('Help')] },
		)

	it('comes back as an outline that counts what it hides', async () => {
		const w = window(big())
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(snapshot.outline).toBe(true)
		expect(snapshot.total).toBeGreaterThan(500)
		const list = find(snapshot, 'List', 'Results')
		expect(list.hiddenChildren).toBeGreaterThan(300)
		expect(list.ref).not.toBe('')
		// Top-level controls stay in view.
		expect(find(snapshot, 'Button', 'Search').ref).not.toBe('')
		await w.adapter.dispose()
	})

	it('lists the control in focus wherever it is', async () => {
		const hidden: Node = { role: 'Edit', label: 'Password', actions: ['set_value'], focused: true }
		const w = window(page({ role: 'List', label: 'Results', children: [...rows(500), hidden] }))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(snapshot.outline).toBe(true)
		expect(find(snapshot, 'Edit', 'Password').states).toContain('focused')
		await w.adapter.dispose()
	})

	it('does not act on a region, and says how to open it', async () => {
		const w = window(big())
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const list = find(snapshot, 'List', 'Results').ref
		const result = await w.adapter.uiAct(list, 'invoke')
		expect(result).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(result.detail).toContain('ui_snapshot {root:')
		expect(w.clicks).toHaveLength(0)
		await w.adapter.dispose()
	})

	it('opens one region, and every ref outside it stays valid', async () => {
		const w = window(big())
		const outline = await w.adapter.uiSnapshot('0x64')
		const list = find(outline, 'List', 'Results').ref
		const search = find(outline, 'Button', 'Search').ref
		const help = find(outline, 'Button', 'Help').ref
		const region = await w.adapter.uiSnapshot(undefined, { root: list })
		// The window may be named in either letter case.
		await w.adapter.uiSnapshot('0X64', { root: list })
		expect(region.region).toBe(true)
		expect(region.windowId).toBe(outline.windowId)
		expect(region.root.name).toBe('Results')
		expect(find(region, 'ListItem', 'Row 7').ref).not.toBe('')
		// The refs the outline gave, outside the region, name the same controls.
		await expect(w.adapter.uiAct(search, 'invoke')).resolves.toMatchObject({
			ok: true,
		})
		await expect(w.adapter.uiAct(help, 'invoke')).resolves.toMatchObject({
			ok: true,
		})
		expect(w.clicks.map((c) => c.token)).toEqual([
			`s${w.clicks[0]?.read}:0`,
			`s${w.clicks[1]?.read}:${500 + 1}`,
		])
		await w.adapter.dispose()
	})

	it('lists a long region in pages, each reporting where the next begins', async () => {
		const w = window(big())
		const outline = await w.adapter.uiSnapshot('0x64')
		const list = find(outline, 'List', 'Results').ref
		const first = await w.adapter.uiSnapshot(undefined, { root: list })
		expect(first.next).toBe(60)
		const second = await w.adapter.uiSnapshot(undefined, {
			root: list,
			offset: 60,
		})
		expect(find(second, 'ListItem', 'Row 60').ref).not.toBe('')
		expect(() => find(second, 'ListItem', 'Row 59')).toThrow()
		let offset = 60
		let last = second
		while (last.next !== undefined) {
			offset = last.next
			last = await w.adapter.uiSnapshot(undefined, { root: list, offset })
		}
		expect(find(last, 'ListItem', 'Row 499').ref).not.toBe('')
		await w.adapter.dispose()
	})

	it('reads the wider tree for a region and fails closed when the region is gone', async () => {
		const w = window(big())
		const outline = await w.adapter.uiSnapshot('0x64')
		const list = find(outline, 'List', 'Results').ref
		w.state.root = page(button('Search', 'search'))
		await expect(w.adapter.uiSnapshot('0x64', { root: list })).rejects.toThrow(/STALE_REF/)
		await expect(w.adapter.uiSnapshot('0x64', { root: 'cua-ui:nope:1' })).rejects.toThrow(
			/STALE_REF/,
		)
		await w.adapter.dispose()
	})

	it('hands a query to the driver', async () => {
		const w = window(big())
		await w.adapter.uiSnapshot('0x64', { query: 'Help' })
		expect(w.state.queries.at(-1)).toMatchObject({ query: 'Help' })
		await w.adapter.dispose()
	})
})

describe('a browser tree that is not built yet', () => {
	it('is read once more when the first walk shows only the frame', async () => {
		const w = window(
			page(
				button('Go'),
				button('Back'),
				button('Reload'),
				button('Stop'),
				button('Home'),
				button('Find'),
				button('Next'),
				button('Prev'),
				button('More'),
				button('Tab'),
				button('Close'),
				button('New'),
				button('Menu'),
			),
			{
				app: 'msedge.exe',
				sparseFirst: true,
			},
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(w.state.reads).toBe(2)
		expect(find(snapshot, 'Button', 'Go').ref).not.toBe('')
		await w.adapter.dispose()
	})
})

describe('identical controls without an id', () => {
	const row = (name: string): Node => ({
		role: 'Group',
		label: name,
		children: [button('Delete')],
	})
	const deleteIn = (snapshot: UiSnapshot, rowName: string): string => {
		const group = find(snapshot, 'Group', rowName)
		return group.children?.[0]?.ref ?? ''
	}

	it('locate: a changed tree never settles identical controls by place or by the one left', () => {
		const make = (rows: string[]) =>
			toUiTree({
				elements: rows.map((_, i) => ({
					element_index: i,
					element_token: `t${i}`,
					role: 'Button',
					label: 'Delete',
					actions: ['invoke'],
				})),
				tree_markdown: [
					'- Window "W"',
					...rows.map((r, i) => `  - Group "${r}"\n    - [${i}] Button "Delete"`),
				].join('\n'),
			})
		const before = make(['A', 'B'])
		const second = before.nodes.find((n) => n.token === 't1')
		const evidence = {
			role: 'Button',
			name: 'Delete',
			path: second?.path ?? [],
			twin: true,
			treeSig: before.signature,
		}
		expect(locate(evidence, before, { actionable: true })).toMatchObject({
			kind: 'found',
		})
		// Rows swapped: the same two buttons, other places.
		expect(locate(evidence, make(['B', 'A']), { actionable: true })).toMatchObject({
			kind: 'ambiguous',
		})
		// The first row deleted: the one left is not known to be the one meant.
		expect(locate(evidence, make(['B']), { actionable: true })).toMatchObject({
			kind: 'ambiguous',
		})
	})

	it('locate: a nameless container is found by place only while it holds as many children', () => {
		const tree = toUiTree({
			elements: [],
			tree_markdown: [
				'- Window "W"',
				'  - List',
				'    - Text "a"',
				'    - Text "b"',
				'  - List',
				'    - Text "c"',
			].join('\n'),
		})
		const second = tree.nodes.filter((n) => n.role === 'List')[1]
		const base = {
			role: 'List',
			name: '',
			path: second?.path ?? [],
			twin: false,
			treeSig: 'other',
		}
		expect(locate({ ...base, childCount: 1 }, tree, { actionable: false })).toMatchObject({
			kind: 'found',
			node: { path: second?.path },
		})
		expect(locate({ ...base, childCount: 5 }, tree, { actionable: false })).toMatchObject({
			kind: 'ambiguous',
		})
	})

	// Changed on purpose: the row the control sits in is evidence, so a swap is no tie.
	it('acts on the control in its own row after the rows swap', async () => {
		const w = window(page(row('A'), row('B')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const deleteB = deleteIn(snapshot, 'B')
		w.state.root = page(row('B'), row('A'))
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(deleteB, 'invoke')
		expect(result).toMatchObject({ ok: true })
		// B is now the first row: handle 0 of the newest read.
		expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:0`)
		await w.adapter.dispose()
	})

	// Changed on purpose: the one left sits in another row, so it is not the control the ref named.
	it('answers STALE_REF when the row of the control was removed and another is left', async () => {
		const w = window(page(row('A'), row('B')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const deleteB = deleteIn(snapshot, 'B')
		w.state.root = page(row('A'))
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(deleteB, 'invoke')
		expect(result).toMatchObject({ ok: false, code: 'STALE_REF' })
		expect(w.clicks).toHaveLength(0)
		await w.adapter.dispose()
	})

	describe('a ref names exactly its control', () => {
		const search = (): Node => ({
			role: 'ComboBox',
			label: 'Search (Ctrl+Alt+E)',
			actions: ['invoke'],
		})
		const pane = (label: string, ...children: Node[]): Node => ({
			role: 'Group',
			label,
			children,
		})
		const twinsWindow = (extra: Node[] = []) =>
			page(pane('Title bar', search()), pane('Side bar', search()), ...extra)
		const searchIn = (snapshot: UiSnapshot, paneName: string): string =>
			find(snapshot, 'Group', paneName).children?.[0]?.ref ?? ''

		it('acts on the second of two same-named controls after the tree changed', async () => {
			const w = window(twinsWindow())
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const second = searchIn(snapshot, 'Side bar')
			expect(second).not.toBe('')
			// A live app changes between any two reads: a status line appears.
			w.state.root = twinsWindow([{ role: 'Text', label: 'Saved just now' }])
			w.state.clock = 10_000
			const result = await w.adapter.uiAct(second, 'invoke')
			expect(result).toMatchObject({ ok: true })
			expect(w.clicks).toHaveLength(1)
			// Handle 1 of the newest read is the second ComboBox (handle 0 is the first).
			expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:1`)
			await w.adapter.dispose()
		})

		it('acts on the first when the two swapped places', async () => {
			const w = window(twinsWindow())
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const first = searchIn(snapshot, 'Title bar')
			w.state.root = page(pane('Side bar', search()), pane('Title bar', search()))
			w.state.clock = 10_000
			await expect(w.adapter.uiAct(first, 'invoke')).resolves.toMatchObject({ ok: true })
			expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:1`)
			await w.adapter.dispose()
		})

		it('acts on the one left when it is the one the ref named', async () => {
			const w = window(twinsWindow())
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const second = searchIn(snapshot, 'Side bar')
			w.state.root = page(pane('Side bar', search()))
			w.state.clock = 10_000
			await expect(w.adapter.uiAct(second, 'invoke')).resolves.toMatchObject({ ok: true })
			expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:0`)
			await w.adapter.dispose()
		})

		it('says STALE_REF, not several fit, when the one left is the other control', async () => {
			const w = window(twinsWindow())
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const second = searchIn(snapshot, 'Side bar')
			w.state.root = page(pane('Title bar', search()))
			w.state.clock = 10_000
			const result = await w.adapter.uiAct(second, 'invoke')
			expect(result).toMatchObject({ ok: false, code: 'STALE_REF', delivery: 'not_delivered' })
			expect(w.clicks).toHaveLength(0)
			await w.adapter.dispose()
		})

		it('still answers AMBIGUOUS_TARGET on a true tie, lists the candidates with refs, and sends nothing', async () => {
			// Twins with the same ancestors and no id: nothing tells them apart once one is gone.
			const w = window(page(search(), search()))
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const second = snapshot.root.children?.[1]?.ref ?? ''
			w.state.root = page(search(), search(), search())
			w.state.clock = 10_000
			const result = await w.adapter.uiAct(second, 'invoke')
			expect(result).toMatchObject({ ok: false, code: 'AMBIGUOUS_TARGET' })
			const detail = (result as { detail?: string }).detail ?? ''
			// The window gained a twin: the answer says so and names the candidates with refs.
			expect(detail).toContain('the window changed')
			expect(detail.match(/cua-ui:/g)?.length).toBe(3)
			expect(w.clicks).toHaveLength(0)
			await w.adapter.dispose()
		})

		it('acts on a once-unique control when a same-named one appears in another container', async () => {
			const w = window(page(pane('Side bar', search())))
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const only = searchIn(snapshot, 'Side bar')
			w.state.root = page(pane('Title bar', search()), pane('Side bar', search()))
			w.state.clock = 10_000
			await expect(w.adapter.uiAct(only, 'invoke')).resolves.toMatchObject({ ok: true })
			expect(w.clicks).toHaveLength(1)
			expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:1`)
			await w.adapter.dispose()
		})
		it('acts on a unique control through a ref another snapshot also handed out', async () => {
			const w = window(page(button('Save'), button('Cancel')))
			await w.adapter.uiSnapshot('0x64')
			// A filtered read gives the same control a second ref.
			w.state.queryRoot = page(button('Cancel'))
			const queried = await w.adapter.uiSnapshot('0x64', { query: 'Cancel' })
			const viaQuery = find(queried, 'Button', 'Cancel').ref
			w.state.root = page(
				{ role: 'Group', label: 'Banner', children: [button('Dismiss')] },
				button('Save'),
				button('Cancel'),
			)
			w.state.clock = 10_000
			await expect(w.adapter.uiAct(viaQuery, 'invoke')).resolves.toMatchObject({ ok: true })
			expect(w.clicks).toHaveLength(1)
			await w.adapter.dispose()
		})
	})

	it('still acts on the right one when the window kept its shape', async () => {
		const w = window(page(row('A'), row('B')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const deleteB = deleteIn(snapshot, 'B')
		w.state.clock = 10_000
		await expect(w.adapter.uiAct(deleteB, 'invoke')).resolves.toMatchObject({
			ok: true,
		})
		expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:1`)
		await w.adapter.dispose()
	})

	it('keeps the places of a full read when a query snapshot comes in between', async () => {
		const w = window(page(row('A'), row('B')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const deleteB = deleteIn(snapshot, 'B')
		w.state.queryRoot = page(button('Delete'))
		await w.adapter.uiSnapshot('0x64', { query: 'Delete' })
		w.state.clock = 10_000
		await expect(w.adapter.uiAct(deleteB, 'invoke')).resolves.toMatchObject({
			ok: true,
		})
		expect(w.clicks[0]?.token).toBe(`s${w.clicks[0]?.read}:1`)
		await w.adapter.dispose()
	})
})

describe('a window handle another program reuses', () => {
	it('does not turn a ref of the old program into a ref of the new one', async () => {
		const w = window(page(button('Save', 'save')))
		const first = await w.adapter.uiSnapshot('0x64')
		const oldSave = find(first, 'Button', 'Save').ref
		w.state.pid = 8
		await w.adapter.listWindows()
		const second = await w.adapter.uiSnapshot('0x64')
		expect(find(second, 'Button', 'Save').ref).not.toBe(oldSave)
		w.state.clock = 10_000
		const result = await w.adapter.uiAct(oldSave, 'invoke')
		expect(result).toMatchObject({ ok: false })
		expect(w.clicks).toHaveLength(0)
		await w.adapter.dispose()
	})
})

describe('refs of a big match set', () => {
	it('hands out a bounded number of refs and keeps the ones it handed out', async () => {
		const many = Array.from({ length: 1_500 }, (_, i) => button(`Item ${i}`))
		const w = window(page(...many))
		w.state.queryRoot = page(...many)
		const snapshot = await w.adapter.uiSnapshot('0x64', { query: 'Item' })
		const refs = (snapshot.root.children ?? []).map((c) => c.ref).filter((r) => r !== '')
		expect(refs.length).toBeGreaterThan(0)
		expect(refs.length).toBeLessThanOrEqual(1_000)
		await expect(w.adapter.uiAct(refs[0] ?? '', 'invoke')).resolves.toMatchObject({ ok: true })
		await w.adapter.dispose()
	})
})

describe('paging an outline', () => {
	it('does not list a nameless container after the cut, so the next page does not repeat it', async () => {
		const rows = Array.from({ length: 500 }, (_, i) => ({
			role: 'ListItem',
			label: `Row ${i}`,
			actions: ['select'],
		}))
		rows.splice(200, 0, {
			role: 'Group',
			label: undefined,
			children: [button('Hidden')],
		} as never)
		const w = window(
			page(button('Search', 'search'), {
				role: 'List',
				label: 'Results',
				children: rows,
			}),
		)
		const outline = await w.adapter.uiSnapshot('0x64')
		const list = find(outline, 'List', 'Results').ref
		const first = await w.adapter.uiSnapshot(undefined, { root: list })
		expect(first.next).toBe(60)
		expect(() => find(first, 'Button', 'Hidden')).toThrow()
		await w.adapter.dispose()
	})
})

describe('an input the driver cannot confirm, judged by what the window shows', () => {
	const text = (label: string): Node => ({ role: 'Text', label })

	it('is verified when the window changed after the click and then held still', async () => {
		const result = text('none')
		const w = window(page(button('Submit'), result), {
			onClick: () => {
				result.label = 'submitted 1'
			},
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(find(snapshot, 'Button', 'Submit').ref, 'invoke')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: { observed: 'submitted 1' },
		})
		expect(outcome.detail).toContain('none')
		await w.adapter.dispose()
	})

	it('is verified by a new window of the same program, named by its title', async () => {
		const w = window(page(button('Open')), {
			onClick: () => {
				w.state.extraWindow = true
			},
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(find(snapshot, 'Button', 'Open').ref, 'invoke')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			readBack: { observed: 'Open' },
		})
		await w.adapter.dispose()
	})

	it('stays unconfirmed when nothing on the window changed', async () => {
		const w = window(page(button('Submit'), text('none')))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(find(snapshot, 'Button', 'Submit').ref, 'invoke')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
		})
		expect(outcome.readBack).toBeUndefined()
		await w.adapter.dispose()
	})

	it('stays unconfirmed when the window was changing by itself', async () => {
		let tick = 0
		const clock = text('t0')
		const w = window(page(button('Submit'), clock))
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const submit = find(snapshot, 'Button', 'Submit').ref
		// The text differs on every read, as a clock's does.
		Object.defineProperty(clock, 'label', {
			get: () => `t${tick++}`,
			configurable: true,
		})
		const outcome = await w.adapter.uiAct(submit, 'invoke')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
		})
		await w.adapter.dispose()
	})
})

describe('choosing an option in a list the driver does not change', () => {
	const ran = {
		kind: 'ran',
		interfered: false,
		stopped: false,
		restoredForeground: true,
		restoredCursor: true,
		heldMs: 1_500,
	}
	const ladder = (outcome: (value: unknown) => unknown): CuaDriverAdapterOptions['foreground'] =>
		({
			quietFor: async () => ({ kind: 'go' }),
			run: async (_request: unknown, burst: (context: unknown) => Promise<unknown>) =>
				outcome(await burst({ checkpoint: async () => undefined })),
		}) as unknown as CuaDriverAdapterOptions['foreground']
	const combo = (): Node => ({
		role: 'ComboBox',
		label: 'Color',
		actions: ['set_value'],
		value: 'red',
	})

	it('focuses it, types the option and confirms it in one burst, then reads it back', async () => {
		const color = combo()
		const sent: string[] = []
		const w = window(page(color), {
			foreground: ladder((value) => ({ ...ran, value })),
			onTool: (call) => {
				sent.push(call.name)
				if (call.name === 'press_key') color.value = 'blue'
			},
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			readBack: { observed: 'blue' },
		})
		expect(sent.filter((name) => name !== 'set_agent_cursor_enabled')).toEqual([
			'set_value',
			'type_text',
			'press_key',
		])
		expect(w.clicks).toHaveLength(1)
		// What was in front was put back, so there is nothing to tell.
		expect(outcome.detail).toBeUndefined()
		await w.adapter.dispose()
	})

	it('offers no other route where the list changed and cannot be judged', async () => {
		const color = combo()
		const w = window(page(color), {
			foreground: ladder((value) => ({ ...ran, value })),
			onTool: (call) => {
				if (call.name === 'press_key') color.value = 'navy blue'
			},
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({ delivery: 'delivered_unverified' })
		expect(outcome.detail ?? '').not.toMatch(/browser tool/)
		await w.adapter.dispose()
	})

	it('fails a choice the person reached into, even where the list reads the option', async () => {
		const color = combo()
		const w = window(page(color), {
			foreground: ladder((value) => ({ ...ran, interfered: true, value })),
			onTool: (call) => {
				if (call.name === 'press_key') color.value = 'blue'
			},
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'delivered_unverified',
		})
		await w.adapter.dispose()
	})

	it('names the browser tool when the keyboard does not change it either', async () => {
		const w = window(page(combo()), {
			foreground: ladder((value) => ({ ...ran, value })),
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered' })
		expect(outcome.detail).toMatch(/browser tool/)
		await w.adapter.dispose()
	})

	it.each([
		{ when: 'the click', tool: 'click', delivery: 'not_delivered', retry: 'safe', sent: [] },
		{
			when: 'the typing',
			tool: 'type_text',
			delivery: 'delivered_unverified',
			retry: 'unsafe',
			sent: ['type_text'],
		},
	])(
		'stops when a password field takes the focus at $when',
		async ({ tool, delivery, retry, sent }) => {
			const color = combo()
			const secret: Node = { role: 'Edit', label: 'Password', actions: ['set_value'] }
			const steal = () => {
				secret.focused = true
			}
			const keys: string[] = []
			const w = window(page(color, secret), {
				foreground: ladder((value) => ({ ...ran, value })),
				...(tool === 'click' ? { onClick: steal } : {}),
				onTool: (call) => {
					if (call.name === 'type_text' || call.name === 'press_key') keys.push(call.name)
					if (call.name === tool) steal()
				},
			})
			const snapshot = await w.adapter.uiSnapshot('0x64')
			const outcome = await w.adapter.uiAct(
				find(snapshot, 'ComboBox', 'Color').ref,
				'set_value',
				'blue',
			)
			expect(outcome).toMatchObject({ ok: false, delivery, retrySafety: retry })
			expect(keys).toEqual(sent)
			await w.adapter.dispose()
		},
	)

	it('says nothing was sent when the screen was not available', async () => {
		const w = window(page(combo()), {
			foreground: ladder(() => ({
				kind: 'blocked',
				block: { code: 'user_active', detail: 'A person is using the screen.' },
			})),
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(outcome.detail).toContain('A person is using the screen.')
		await w.adapter.dispose()
	})
})

describe('when the keyboard-and-mouse helper is down', () => {
	const blocked = {
		code: 'monitor_unavailable',
		detail:
			"This computer cannot watch for the user's keyboard and mouse (the Windows helper stopped while starting (exit code 1): blocked), so the screen is not used and nothing was sent. Ask the user to do this step if it needs the screen.",
		reason: 'the Windows helper stopped while starting (exit code 1): blocked',
	}
	const down = (): CuaDriverAdapterOptions['foreground'] =>
		({
			quietFor: async () => ({ kind: 'go' }),
			run: async () => ({ kind: 'blocked', block: blocked }),
		}) as unknown as CuaDriverAdapterOptions['foreground']

	it('does not send a ui_act click that fell back to the screen back into ui_act', async () => {
		const w = window(page(button('Save')), {
			foreground: down(),
			refuseBackgroundClick: () => ({
				result: {
					isError: true,
					structuredContent: { code: 'background_unavailable' },
					content: [{ type: 'text', text: 'needs real focus' }],
				},
			}),
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(find(snapshot, 'Button', 'Save').ref, 'invoke')
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(outcome.detail).toContain('could not be pressed in the background')
		expect(outcome.detail).toContain('exit code 1): blocked')
		expect(outcome.detail).toMatch(/another control, or ask the user/i)
		expect(outcome.detail).not.toMatch(/ui_act/)
		await w.adapter.dispose()
	})

	it('gives the same advice when choosing an option by keyboard', async () => {
		const w = window(
			page({
				role: 'ComboBox',
				label: 'Color',
				actions: ['set_value'],
				value: 'red',
			}),
			{
				foreground: down(),
			},
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const outcome = await w.adapter.uiAct(
			find(snapshot, 'ComboBox', 'Color').ref,
			'set_value',
			'blue',
		)
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered' })
		expect(outcome.detail).toContain('could not be pressed in the background')
		expect(outcome.detail).not.toMatch(/ui_act/)
		await w.adapter.dispose()
	})
})

describe('settling after acting on a control', () => {
	it('takes the window’s change marker before the control is acted on and waits from it', async () => {
		const log: string[] = []
		const waits: { since?: number }[] = []
		let marker = 40
		const backend = {
			id: 'fake',
			isReady: true,
			warm() {},
			ready: async () => true,
			listWindows: async () => [
				{
					windowId: '0x64',
					processId: 7,
					processName: 'app.exe',
					title: 'Page',
					bounds: { x: 0, y: 0, width: 800, height: 600 },
					minimized: false,
					focused: true,
					z: 0,
				},
			],
			listDisplays: async () => [],
			snapshot: async () => {
				throw new Error('not used')
			},
			seq: async () => {
				log.push('seq')
				return marker++
			},
			waitForChange: async (request: { since?: number }) => {
				waits.push(request)
				return {
					changed: true,
					settled: true,
					firstEventMs: 3,
					settledMs: 120,
					events: 1,
					newWindows: [],
				}
			},
			identity: async () => {
				throw new Error('not used')
			},
			resolve: async () => {
				throw new Error('not used')
			},
			close: async () => {},
		} as unknown as NonNullable<CuaDriverAdapterOptions['a11y']>
		const w = window(page(button('Save')), {
			effect: 'confirmed',
			a11y: backend,
			onClick: () => log.push('click'),
		})
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const save = find(snapshot, 'Button', 'Save').ref
		log.length = 0
		await w.adapter.uiAct(save, 'invoke')
		// The marker came first, then the click; the settle counts from that marker.
		expect(log.indexOf('seq')).toBeGreaterThan(-1)
		expect(log.indexOf('seq')).toBeLessThan(log.indexOf('click'))
		const settled = await w.adapter.settleAfterInput({
			windowId: '0x64',
			budgetMs: 500,
		})
		expect(settled).toEqual({ waitedMs: 120, changed: true })
		expect(waits[0]?.since).toBeDefined()
		await w.adapter.dispose()
	})
})

describe('reading a large window for what is wanted', () => {
	const rows = (n: number): Node[] =>
		Array.from({ length: n }, (_, i) => ({
			role: 'ListItem',
			label: `Row ${i}`,
			actions: ['select'],
		}))

	it('lists a window of a few hundred controls whole, with how many it holds', async () => {
		const w = window(
			page(button('Search'), {
				role: 'List',
				label: 'Results',
				children: rows(330),
			}),
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(snapshot.outline).toBeUndefined()
		expect(snapshot.total).toBeGreaterThan(330)
		expect(find(snapshot, 'ListItem', 'Row 329').ref).not.toBe('')
		await w.adapter.dispose()
	})

	it('shows an outline of 300 controls and counts the rest', async () => {
		const w = window(
			page(button('Search'), {
				role: 'List',
				label: 'Results',
				children: rows(450),
			}),
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(snapshot.outline).toBe(true)
		const list = find(snapshot, 'List', 'Results')
		// 20 children of one parent are listed, the rest are counted.
		expect(list.children).toHaveLength(20)
		expect(list.hiddenChildren).toBe(430)
		await w.adapter.dispose()
	})

	it('keeps only the controls of a role, with the elements above them', async () => {
		const w = window(
			page(
				button('Search'),
				{ role: 'List', label: 'Results', children: rows(450) },
				{
					role: 'Group',
					label: 'Footer',
					children: [
						{ role: 'Text', label: 'Status' },
						{ role: 'Group', children: [button('Help')] },
					],
				},
			),
		)
		const snapshot = await w.adapter.uiSnapshot('0x64', { role: 'Button' })
		expect(snapshot.outline).toBeUndefined()
		expect(find(snapshot, 'Button', 'Search').ref).not.toBe('')
		const help = find(snapshot, 'Button', 'Help')
		expect(help.ref).not.toBe('')
		// The groups above Help stay; the list and the text do not.
		expect(find(snapshot, 'Group', 'Footer')).toBeDefined()
		const names: string[] = []
		const walk = (element: UiElement): void => {
			names.push(`${element.role}:${element.name}`)
			for (const child of element.children ?? []) walk(child)
		}
		walk(snapshot.root)
		expect(names.some((name) => name.startsWith('ListItem'))).toBe(false)
		expect(names).not.toContain('Text:Status')
		// A ref from the filtered read acts on the right control.
		await expect(w.adapter.uiAct(help.ref, 'invoke')).resolves.toMatchObject({
			ok: true,
		})
		expect(w.clicks).toHaveLength(1)
		// Several roles, any case.
		const both = await w.adapter.uiSnapshot('0x64', { role: 'button, text' })
		expect(find(both, 'Text', 'Status')).toBeDefined()
		await w.adapter.dispose()
	})

	it('answers a role nothing has with the window alone', async () => {
		const w = window(page(button('Search')))
		const snapshot = await w.adapter.uiSnapshot('0x64', { role: 'Slider' })
		expect(snapshot.root.children ?? []).toHaveLength(0)
		await w.adapter.dispose()
	})

	it('reports the focused control and the selected text when the driver says them', async () => {
		const w = window(
			page(button('Search'), {
				role: 'Edit',
				label: 'Name',
				actions: ['set_value'],
				focused: true,
			}),
			{ selectedText: 'Ada' },
		)
		const snapshot = await w.adapter.uiSnapshot('0x64')
		expect(find(snapshot, 'Edit', 'Name').states).toContain('focused')
		expect(find(snapshot, 'Button', 'Search').states ?? []).not.toContain('focused')
		expect(snapshot.selectedText).toBe('Ada')
		await w.adapter.dispose()
	})
})

describe('filling a text box the value call did not change', () => {
	const ran = {
		kind: 'ran',
		interfered: false,
		stopped: false,
		restoredForeground: true,
		restoredCursor: true,
		heldMs: 1_500,
	}
	const ladder = (
		front?: () => Promise<string | undefined>,
	): CuaDriverAdapterOptions['foreground'] =>
		({
			quietFor: async () => ({ kind: 'go' }),
			// No classic edit control is under the box: the message route finds nothing.
			editText: async () => ({ found: false, reason: 'no edit control' }),
			run: async (_request: unknown, burst: (context: unknown) => Promise<unknown>) => ({
				...ran,
				value: await burst({ checkpoint: async () => undefined, ...(front ? { front } : {}) }),
			}),
		}) as unknown as CuaDriverAdapterOptions['foreground']
	const composer = (label = 'Message', value = 'Type a message\n', focused = true): Node => ({
		role: 'Edit',
		label,
		actions: ['set_value'],
		value,
		...(focused ? { focused: true } : {}),
	})
	const names = (calls: ToolCall[]): string[] =>
		calls
			.map((call) => call.name)
			.filter(
				(name) =>
					![
						'set_agent_cursor_enabled',
						'list_windows',
						'get_window_state',
						'start_session',
						'get_screen_size',
					].includes(name),
			)
	const keys = (calls: ToolCall[]): unknown[] =>
		calls.filter((call) => call.name === 'hotkey').map((call) => call.arguments.keys)
	const unavailable = {
		result: { isError: true, content: [{ type: 'text', text: 'clipboard_unavailable' }] },
	}
	const act = async (w: ReturnType<typeof window>, text: string, label = 'Message') => {
		const snapshot = await w.adapter.uiSnapshot('0x64')
		return w.adapter.uiAct(find(snapshot, 'Edit', label).ref, 'set_value', text)
	}

	it('uses the value call alone when the box takes it', async () => {
		const box = composer('Message', 'old')
		const w = window(page(box), {
			foreground: ladder(),
			onTool: (call) => {
				if (call.name === 'set_value') box.value = String(call.arguments.value)
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(names(w.calls)).toEqual(['set_value'])
		await w.adapter.dispose()
	})

	it('types into the box when set_value was ignored, and says so', async () => {
		const box = composer()
		const w = window(page(box), {
			foreground: ladder(async () => '0x64'),
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, 'merhaba dünya, İyi günler ığş')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			readBack: { observed: 'merhaba dünya, İyi günler ığş' },
		})
		expect(outcome.detail).toMatch(/ignored set_value/)
		expect(outcome.detail).toMatch(/Typed into the box/)
		expect(names(w.calls)).toEqual(['set_value', 'click', 'hotkey', 'type_text'])
		expect(keys(w.calls)).toEqual([['ctrl', 'a']])
		expect(w.calls.find((call) => call.name === 'type_text')?.arguments).toMatchObject({
			text: 'merhaba dünya, İyi günler ığş',
			delivery_mode: 'foreground',
		})
		await w.adapter.dispose()
	})

	it('sends no key when the focus is not in the box window after the click', async () => {
		const w = window(page(composer()), { foreground: ladder(async () => '0x999') })
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(outcome.detail).toMatch(/focus is not in the box/)
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	it('sends no key when the front window cannot be read', async () => {
		const w = window(page(composer()), { foreground: ladder(async () => undefined) })
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	it('stops typing when another window takes the focus part-way', async () => {
		const reads: string[] = ['0x64', '0x64', '0x999']
		const w = window(page(composer()), {
			foreground: ladder(async () => reads.shift() ?? '0x999'),
		})
		const outcome = await act(w, 'first\nsecond')
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(outcome.detail).toMatch(/focus left/)
		expect(w.calls.filter((call) => call.name === 'type_text')).toHaveLength(1)
		expect(keys(w.calls)).toEqual([['ctrl', 'a']])
		await w.adapter.dispose()
	})

	it('shows a hint as an empty box, not as its content', async () => {
		const w = window(page(composer()), { foreground: ladder() })
		const snapshot = await w.adapter.uiSnapshot('0x64')
		const box = find(snapshot, 'Edit', 'Message')
		expect(box.value).toBeUndefined()
		expect(box.states).toContain('empty')
		await w.adapter.dispose()
	})

	it('does not count a hint that is still there as the typed text', async () => {
		const w = window(page(composer()), { foreground: ladder() })
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(outcome.detail).toMatch(/only its hint/)
		await w.adapter.dispose()
	})

	it('pastes a long text and puts the clipboard back', async () => {
		const box = composer()
		const long = 'long text. '.repeat(60)
		const written: string[] = []
		const w = window(page(box), {
			foreground: ladder(),
			answer: (call) => {
				if (call.name === 'clipboard_read')
					return toolResult({ content_kind: 'text', text: 'what the person copied' })
				return undefined
			},
			onTool: (call) => {
				if (call.name === 'clipboard_write') written.push(String(call.arguments.text))
				if (call.name === 'hotkey' && (call.arguments.keys as string[]).includes('v'))
					box.value = long
			},
		})
		const outcome = await act(w, long)
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(outcome.detail).toMatch(/Pasted/)
		expect(written).toEqual([long, 'what the person copied'])
		expect(keys(w.calls)).toEqual([
			['ctrl', 'a'],
			['ctrl', 'v'],
		])
		expect(names(w.calls)).not.toContain('type_text')
		await w.adapter.dispose()
	})

	it('types a long text when the clipboard cannot be read, so it is never left behind', async () => {
		const box = composer()
		const long = 'long text. '.repeat(60)
		const w = window(page(box), {
			foreground: ladder(),
			answer: (call) => (call.name.startsWith('clipboard') ? unavailable : undefined),
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, long)
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(names(w.calls)).not.toContain('clipboard_write')
		await w.adapter.dispose()
	})

	it('enters a line break as Shift+Enter and never presses Enter', async () => {
		const box = composer()
		const parts: string[] = []
		const w = window(page(box), {
			foreground: ladder(),
			answer: (call) => (call.name.startsWith('clipboard') ? unavailable : undefined),
			onTool: (call) => {
				if (call.name === 'type_text') {
					parts.push(String(call.arguments.text))
					box.value = parts.join('\n')
				}
			},
		})
		const outcome = await act(w, 'first line\nsecond line')
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(outcome.detail).toMatch(/Shift\+Enter/)
		expect(keys(w.calls)).toEqual([
			['ctrl', 'a'],
			['shift', 'return'],
		])
		expect(names(w.calls)).not.toContain('press_key')
		expect(parts).toEqual(['first line', 'second line'])
		await w.adapter.dispose()
	})

	it('types into a box that has no value pattern', async () => {
		const box = composer('Message', '')
		const w = window(page(box), {
			foreground: ladder(),
			answer: (call) =>
				call.name === 'set_value'
					? {
							result: {
								isError: true,
								content: [{ type: 'text', text: 'element does not implement ValuePattern' }],
							},
						}
					: undefined,
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(outcome.detail).toMatch(/no value to set/)
		await w.adapter.dispose()
	})

	it('types nothing when the box is gone and another control holds the focus', async () => {
		const box = composer()
		const other: Node = { role: 'Edit', label: 'Password', actions: ['set_value'] }
		const root = page(box, other)
		const w = window(root, {
			foreground: ladder(async () => '0x64'),
			onClick: () => {
				other.focused = true
				root.children = [other]
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	it('types nothing into a field named like a password', async () => {
		const w = window(page(composer('Password', 'x')), { foreground: ladder() })
		const outcome = await act(w, 'hello', 'Password')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered' })
		expect(names(w.calls)).toEqual(['set_value'])
		await w.adapter.dispose()
	})

	it('says to click and type when the screen cannot be used', async () => {
		const w = window(page(composer('Message', 'old')))
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered' })
		expect(outcome.detail).toMatch(/type_text/)
		expect(names(w.calls)).toEqual(['set_value'])
		await w.adapter.dispose()
	})

	it('types nothing when another control in the window holds the focus', async () => {
		const box = composer('Message', 'Type a message\n', false)
		const other: Node = { role: 'Edit', label: 'Search', actions: ['set_value'], focused: true }
		const w = window(page(box, other), { foreground: ladder(async () => '0x64') })
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(outcome.detail).toMatch(/another control/)
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	it('stops when the focus moves to another control part-way', async () => {
		const box = composer()
		const other: Node = { role: 'Edit', label: 'Search', actions: ['set_value'] }
		const w = window(page(box, other), {
			foreground: ladder(async () => '0x64'),
			onTool: (call) => {
				if (call.name === 'hotkey') {
					box.focused = false
					other.focused = true
				}
			},
		})
		const outcome = await act(w, 'first\nsecond')
		expect(outcome).toMatchObject({ ok: false, delivery: 'delivered_unverified' })
		expect(outcome.detail).toMatch(/focus left the box/)
		expect(w.calls.filter((call) => call.name === 'type_text')).toHaveLength(0)
		await w.adapter.dispose()
	})

	it('does not type as well where set_value was taken and the focus cannot be read', async () => {
		const box = composer('Message', 'Type a message\n', false)
		const w = window(page(box), {
			foreground: ladder(async () => '0x64'),
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(outcome.detail).toMatch(/does not report which control holds the focus/)
		expect(outcome.detail).toMatch(/It was not typed as well/)
		expect(keys(w.calls)).toEqual([])
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	it('does not select all where the focus cannot be read: it types at the caret and says unverified', async () => {
		const box = composer('Message', 'Type a message\n', false)
		const w = window(page(box), {
			foreground: ladder(async () => '0x64'),
			answer: (call) =>
				call.name === 'set_value'
					? {
							result: {
								isError: true,
								content: [{ type: 'text', text: 'element does not implement ValuePattern' }],
							},
						}
					: undefined,
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(outcome.detail).toMatch(/does not report which control holds the focus/)
		expect(keys(w.calls)).toEqual([])
		expect(names(w.calls)).toEqual(['set_value', 'click', 'type_text'])
		await w.adapter.dispose()
	})

	it('fails a fill the person reached into, also where the focus cannot be read', async () => {
		const box = composer('Message', 'Type a message\n', false)
		const w = window(page(box), {
			foreground: {
				quietFor: async () => ({ kind: 'go' }),
				editText: async () => ({ found: false, reason: 'no edit control' }),
				run: async (_request: unknown, burst: (context: unknown) => Promise<unknown>) => ({
					...ran,
					interfered: true,
					value: await burst({ checkpoint: async () => undefined }),
				}),
			} as unknown as CuaDriverAdapterOptions['foreground'],
			answer: (call) =>
				call.name === 'set_value'
					? {
							result: {
								isError: true,
								content: [{ type: 'text', text: 'element does not implement ValuePattern' }],
							},
						}
					: undefined,
			onTool: (call) => {
				if (call.name === 'type_text') box.value = String(call.arguments.text)
			},
		})
		const outcome = await act(w, 'hello')
		expect(outcome).toMatchObject({
			ok: false,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(outcome.detail).toMatch(/used the keyboard or mouse/)
		await w.adapter.dispose()
	})

	it('does not clear a box by select-all and delete where the focus cannot be read', async () => {
		const w = window(page(composer('Message', 'old text', false)), {
			foreground: ladder(async () => '0x64'),
		})
		const outcome = await act(w, '')
		expect(outcome).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(names(w.calls)).toEqual(['set_value', 'click'])
		await w.adapter.dispose()
	})

	describe('a paste a rich editor reads late', () => {
		const long = 'long text. '.repeat(60)
		const copied = 'what the person copied'
		const setup = (landsAfter: number | undefined, otherwise?: string) => {
			const box = composer()
			const written: string[] = []
			const order: string[] = []
			let pasteKey = false
			let waits = 0
			const w = window(page(box), {
				foreground: ladder(),
				settle: async () => {
					if (!pasteKey) return
					waits += 1
					if (landsAfter !== undefined && waits >= landsAfter) box.value = long
					else if (otherwise !== undefined) box.value = otherwise
				},
				answer: (call) =>
					call.name === 'clipboard_read'
						? toolResult({ content_kind: 'text', text: copied })
						: undefined,
				onTool: (call) => {
					if (call.name === 'clipboard_write') {
						written.push(String(call.arguments.text))
						order.push(`write:${written.length}`)
					}
					if (call.name === 'hotkey' && (call.arguments.keys as string[]).includes('v'))
						pasteKey = true
					if (call.name === 'type_text') box.value = String(call.arguments.text)
				},
			})
			return { w, written, order, waits: () => waits }
		}

		it('keeps the clipboard until the text shows, re-reading the box', async () => {
			const t = setup(3)
			const outcome = await act(t.w, long)
			expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
			expect(t.waits()).toBe(3)
			expect(t.written).toEqual([long, copied])
			expect(names(t.w.calls)).not.toContain('type_text')
			await t.w.adapter.dispose()
		})

		it('does not type the text again when the paste has not shown and the box is unchanged', async () => {
			const t = setup(undefined)
			const outcome = await act(t.w, long)
			expect(outcome).toMatchObject({
				ok: false,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
			expect(t.waits()).toBe(4)
			expect(t.written).toEqual([long, copied])
			expect(t.w.calls.filter((call) => call.name === 'type_text')).toHaveLength(0)
			expect(keys(t.w.calls).filter((chord) => (chord as string[]).includes('v'))).toHaveLength(1)
			expect(outcome.detail).toMatch(
				/pasted but the box did not show it, so it was not typed again/,
			)
			await t.w.adapter.dispose()
		})

		it('does not type a second time when the box holds something else, and reports not verified', async () => {
			const t = setup(undefined, 'something else')
			const outcome = await act(t.w, long)
			expect(outcome).toMatchObject({
				ok: false,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
			expect(outcome.detail).toMatch(/not typed again/)
			expect(t.written).toEqual([long, copied])
			expect(names(t.w.calls)).not.toContain('type_text')
			await t.w.adapter.dispose()
		})
	})

	it('clears a box with select-all and delete', async () => {
		const box = composer('Message', 'old text')
		const w = window(page(box), {
			foreground: ladder(),
			onTool: (call) => {
				if (call.name === 'press_key') box.value = ''
			},
		})
		const outcome = await act(w, '')
		expect(outcome).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(names(w.calls)).toEqual(['set_value', 'click', 'hotkey', 'press_key'])
		await w.adapter.dispose()
	})
})
