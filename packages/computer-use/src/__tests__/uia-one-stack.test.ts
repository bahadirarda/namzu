/**
 * One Windows UIA stack, one ref space: the model holds the driver's refs; a
 * toggle, expand or select goes through the helper's pattern when the helper
 * names the same control, and through the driver otherwise.
 */
import { describe, expect, it } from 'vitest'
import type {
	A11yFingerprint,
	A11yResolution,
	A11ySeq,
	A11ySnapshot,
	A11ySnapshotRequest,
	A11yWaitResult,
	A11yWindow,
	AccessibilityBackend,
} from '../a11y/index.js'
import { A11yError } from '../a11y/interface.js'
import { CuaDriverAdapter } from '../adapters/cua-driver/adapter.js'
import { judgeHelperAct } from '../native/act-route.js'
import { joinHelperNode } from '../native/join.js'
import type { NativeActReply, NativeNode } from '../native/protocol.js'
import { type FakeServerScript, fakeSpawner, toolResult } from './fake-mcp-process.js'

const node = (over: Partial<NativeNode> & { index: number }): NativeNode => ({
	ref: `r1.${over.index}`,
	parent: 0,
	depth: 1,
	role: 'Button',
	bounds: { x: 10, y: 20, width: 80, height: 24 },
	enabled: true,
	offscreen: false,
	focused: false,
	actions: ['toggle'],
	...over,
})

describe('joinHelperNode', () => {
	const facts = { role: 'button', name: 'Chat', bounds: { x: 11, y: 19, width: 80, height: 25 } }

	it('joins by place when role, name and bounds agree within rounding', () => {
		const joined = joinHelperNode(facts, [
			node({ index: 1, name: 'Chat' }),
			node({ index: 2, name: 'Other' }),
		])
		expect(joined).toMatchObject({ kind: 'found', by: 'place', node: { index: 1 } })
	})

	it('joins by automation id when it names one control', () => {
		const joined = joinHelperNode({ ...facts, automationId: 'chat', bounds: undefined }, [
			node({ index: 1, name: 'x', automationId: 'chat' }),
			node({ index: 2, name: 'x', automationId: 'other' }),
		])
		expect(joined).toMatchObject({ kind: 'found', by: 'automationId', node: { index: 1 } })
	})

	it('does not guess between two controls that fit', () => {
		const joined = joinHelperNode(facts, [
			node({ index: 1, name: 'Chat' }),
			node({ index: 2, name: 'chat' }),
		])
		expect(joined).toEqual({ kind: 'ambiguous', candidates: 2 })
	})

	it('names nothing when the driver gave no place and no id', () => {
		expect(
			joinHelperNode({ role: 'button', name: 'Chat' }, [node({ index: 1, name: 'Chat' })]),
		).toEqual({
			kind: 'none',
		})
	})

	it('does not join a control of another role or another place', () => {
		expect(joinHelperNode(facts, [node({ index: 1, name: 'Chat', role: 'Edit' })])).toEqual({
			kind: 'none',
		})
		expect(
			joinHelperNode(facts, [
				node({ index: 1, name: 'Chat', bounds: { x: 300, y: 20, width: 80, height: 24 } }),
			]),
		).toEqual({ kind: 'none' })
	})

	it('treats check box spellings as one role', () => {
		const joined = joinHelperNode({ ...facts, role: 'check_box' }, [
			node({ index: 1, name: 'Chat', role: 'CheckBox' }),
		])
		expect(joined.kind).toBe('found')
	})
})

describe('judgeHelperAct', () => {
	const reply = (over: Partial<NativeActReply>): NativeActReply => ({
		done: true,
		via: 'pattern',
		index: 1,
		revision: 1,
		...over,
	})
	it('verified toggle is unsafe to repeat', () => {
		expect(
			judgeHelperAct('toggle', 'Chat', reply({ verified: true, after: { toggle: 'on' } })),
		).toMatchObject({
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: { observed: 'on' },
		})
	})
	it('a toggle that did not change says so and is not safe to send again', () => {
		const result = judgeHelperAct(
			'toggle',
			'Chat',
			reply({ verified: false, after: { toggle: 'off' } }),
		)
		expect(result).toMatchObject({ delivery: 'delivered_unverified', retrySafety: 'unsafe' })
		expect(result.detail).toMatch(/nothing changed \(state: off\)/)
		expect(result.detail).toMatch(/a second press would undo it\.$/)
	})
	it('no read-back stays unverified and unsafe', () => {
		expect(judgeHelperAct('select', 'Row', reply({}))).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
	})
	it('verified expand reads the expand state', () => {
		expect(
			judgeHelperAct('expand', 'Menu', reply({ verified: true, after: { expand: 'expanded' } })),
		).toMatchObject({
			delivery: 'delivered_verified',
			readBack: { observed: 'expanded' },
		})
	})
})

class FakeActor implements AccessibilityBackend {
	readonly id = 'fake-native'
	isReady = true
	canAct = true
	nodes: NativeNode[] = []
	acts: { ref: string; action: string; windowId: string }[] = []
	snapshots = 0
	snapshotError: Error | undefined
	truncated = false
	onAct: () => NativeActReply = () => ({
		done: true,
		via: 'pattern',
		verified: true,
		after: { toggle: 'on' },
		index: 1,
		revision: 1,
	})
	warm(): void {}
	async ready(): Promise<boolean> {
		return true
	}
	async listWindows(): Promise<readonly A11yWindow[]> {
		throw new Error('window list comes from the driver here')
	}
	async listDisplays(): Promise<never[]> {
		return []
	}
	async snapshot(request: A11ySnapshotRequest): Promise<A11ySnapshot> {
		this.snapshots++
		if (this.snapshotError) throw this.snapshotError
		return {
			windowId: request.windowId,
			revision: 1,
			nodes: this.nodes,
			total: this.nodes.length,
			truncated: this.truncated,
			skeleton: false,
			readMs: 1,
		}
	}
	async seq(): Promise<A11ySeq> {
		throw new Error('no marker')
	}
	async waitForChange(): Promise<A11yWaitResult> {
		throw new Error('no wait')
	}
	async identity(): Promise<A11yFingerprint> {
		throw new Error('not used')
	}
	async resolve(): Promise<A11yResolution> {
		throw new Error('not used')
	}
	async close(): Promise<void> {}
	async act(request: { windowId: string; ref?: string; action: string }): Promise<NativeActReply> {
		this.acts.push({ ref: request.ref ?? '', action: request.action, windowId: request.windowId })
		return this.onAct()
	}
}

function rig(actor: FakeActor, toggle = 'off') {
	const calls: string[] = []
	const script: FakeServerScript = {
		tool: (call) => {
			calls.push(call.name)
			switch (call.name) {
				case 'list_windows':
					return toolResult({
						windows: [
							{
								window_id: 100,
								pid: 7,
								app_name: 'page.exe',
								title: 'Form',
								bounds: { x: 0, y: 0, width: 800, height: 600 },
								z_index: 1,
							},
						],
					})
				case 'get_window_state':
					return toolResult({
						window_title: 'Form',
						app_name: 'page.exe',
						elements: [
							{
								element_index: 0,
								element_token: 'r:0',
								role: 'Button',
								label: 'Chat',
								frame: { x: 10, y: 20, w: 80, h: 24 },
								toggle_state: toggle,
								enabled: true,
								actions: ['toggle'],
							},
						],
					})
				default:
					return toolResult({ effect: 'unverifiable', route: 'accessibility' })
			}
		},
	}
	const adapter = new CuaDriverAdapter({
		executable: '/cache/cua-driver.exe',
		env: {},
		spawnProcess: fakeSpawner(script).spawnProcess,
		requestTimeoutMs: 1_000,
		startTimeoutMs: 1_000,
		settle: async () => undefined,
		a11y: actor,
	})
	return { adapter, calls }
}

async function chatRef(adapter: CuaDriverAdapter): Promise<string> {
	const snapshot = await adapter.uiSnapshot('0x64')
	let found: string | undefined
	const walk = (e: typeof snapshot.root): void => {
		if (e.ref && e.name === 'Chat') found = e.ref
		for (const c of e.children ?? []) walk(c)
	}
	walk(snapshot.root)
	if (!found) throw new Error('no Chat')
	return found
}

describe('the adapter with the helper beside the driver', () => {
	it('toggles through the helper, by the joined control, and never clicks', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, ref: 'r1.3', name: 'Chat' })]
		const { adapter, calls } = rig(actor)
		const ref = await chatRef(adapter)
		const result = await adapter.uiAct(ref, 'toggle')
		expect(result).toMatchObject({ delivery: 'delivered_verified', readBack: { observed: 'on' } })
		expect(actor.acts).toEqual([{ ref: 'r1.3', action: 'toggle', windowId: '0x64' }])
		expect(calls).not.toContain('click')
		await adapter.dispose()
	})

	it('uses the driver when the helper cannot place the control', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Elsewhere' })]
		const { adapter, calls } = rig(actor)
		await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(actor.acts).toEqual([])
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('uses the driver when the helper cannot act (an older helper)', async () => {
		const actor = new FakeActor()
		actor.canAct = false
		actor.nodes = [node({ index: 3, name: 'Chat' })]
		const { adapter, calls } = rig(actor)
		const ref = await chatRef(adapter)
		// The read of the controls asks the helper which of them are password fields; acting does not.
		const read = actor.snapshots
		await adapter.uiAct(ref, 'toggle')
		expect(actor.snapshots).toBe(read)
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('uses the driver when the helper cannot read the window', async () => {
		const actor = new FakeActor()
		actor.snapshotError = new A11yError('chromium_not_activated', 'no')
		const { adapter, calls } = rig(actor)
		await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('uses the driver when the helper read was cut short (a twin could sit past the cut)', async () => {
		const actor = new FakeActor()
		actor.truncated = true
		const { adapter, calls } = rig(actor)
		await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(actor.acts).toHaveLength(0)
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('uses the driver when the control offers no such pattern to the helper', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Chat', actions: ['invoke'] })]
		const { adapter, calls } = rig(actor)
		await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(actor.acts).toEqual([])
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('falls through to the driver only for a refusal that came before anything was sent', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Chat' })]
		actor.onAct = () => {
			throw new A11yError('background_unavailable', 'no pattern')
		}
		const { adapter, calls } = rig(actor)
		await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(calls).toContain('click')
		await adapter.dispose()
	})

	it('does not press twice when the helper timed out after the pattern call', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Chat' })]
		actor.onAct = () => {
			throw new A11yError('timeout', 'no answer')
		}
		const { adapter, calls } = rig(actor)
		const result = await adapter.uiAct(await chatRef(adapter), 'toggle')
		expect(result).toMatchObject({ delivery: 'delivered_unverified', retrySafety: 'unsafe' })
		expect(calls).not.toContain('click')
		await adapter.dispose()
	})

	it('says a turned-off control got nothing', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Chat' })]
		actor.onAct = () => {
			throw new A11yError('disabled', 'off')
		}
		const { adapter, calls } = rig(actor)
		expect(await adapter.uiAct(await chatRef(adapter), 'toggle')).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(calls).not.toContain('click')
		await adapter.dispose()
	})

	it('an invoke stays with the driver', async () => {
		const actor = new FakeActor()
		actor.nodes = [node({ index: 3, name: 'Chat' })]
		const { adapter } = rig(actor)
		const ref = await chatRef(adapter)
		await adapter.uiAct(ref, 'invoke').catch(() => undefined)
		expect(actor.acts).toEqual([])
		await adapter.dispose()
	})
})
