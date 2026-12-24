import { describe, expect, it, vi } from 'vitest'
import type {
	EngineUpdateAnnouncement,
	EngineUpdateNotice,
	EngineUpdatesState,
} from '../shared/engine-update-protocol.js'
import { connectEngineUpdates, modalDialogOpen } from './use-engine-updates.js'

const behind: EngineUpdatesState = {
	checking: false,
	items: [
		{
			id: 'codex-cli',
			name: 'Codex CLI',
			package: '@openai/codex',
			installed: '0.154.0',
			latest: '0.162.0',
			method: 'npm-global',
			status: 'available',
			runnable: true,
		},
	],
}
const quiet: EngineUpdatesState = { checking: false, items: [] }

function setup(announcements: EngineUpdateAnnouncement[] = []) {
	let push: (state: EngineUpdatesState) => void = () => undefined
	let notice: (value: EngineUpdateNotice) => void = () => undefined
	const stops = { state: vi.fn(), notice: vi.fn() }
	const claims = vi.fn(async () => announcements)
	const api = {
		engineUpdates: vi.fn(async () => quiet),
		onEngineUpdates: vi.fn((listener: (state: EngineUpdatesState) => void) => {
			push = listener
			return stops.state
		}),
		onEngineUpdateNotice: vi.fn((listener: (value: EngineUpdateNotice) => void) => {
			notice = listener
			return stops.notice
		}),
		claimEngineUpdateAnnouncements: claims,
	}
	const sink = { set: vi.fn(), notify: vi.fn(() => 'id'), openUpdates: vi.fn() }
	const stop = connectEngineUpdates(api, sink)
	return {
		api,
		sink,
		stop,
		stops,
		claims,
		push: (state: EngineUpdatesState) => push(state),
		notice: (value: EngineUpdateNotice) => notice(value),
	}
}

const flush = async () => {
	for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

describe('following main’s engine updates', () => {
	it('reads the state once and follows what is pushed', async () => {
		const t = setup()
		await flush()
		expect(t.sink.set).toHaveBeenCalledWith(quiet)
		t.push(behind)
		expect(t.sink.set).toHaveBeenLastCalledWith(behind)
	})

	// .changeset/desktop-programs-are-not-updates.md: no toast for a version found by itself.
	it('announces nothing by itself for a program that is behind, and claims nothing', async () => {
		const t = setup([{ id: 'codex-cli', name: 'Codex CLI', version: '0.162.0' }])
		await flush()
		t.push(behind)
		t.push(behind)
		await flush()
		expect(t.sink.set).toHaveBeenLastCalledWith(behind)
		expect(t.claims).not.toHaveBeenCalled()
		expect(t.sink.notify).not.toHaveBeenCalled()
		expect(t.sink.openUpdates).not.toHaveBeenCalled()
	})

	it('shows the notices of an update the person started', async () => {
		const t = setup()
		t.notice({ text: 'Codex CLI updated to 0.162.0', tone: 'success' })
		t.notice({ text: 'Update failed — see the terminal', tone: 'error' })
		expect(t.sink.notify.mock.calls).toEqual([
			['Codex CLI updated to 0.162.0', { tone: 'success' }],
			['Update failed — see the terminal', { tone: 'error' }],
		])
	})

	it('stops listening, and a late answer after that changes nothing', async () => {
		const t = setup([{ id: 'codex-cli', name: 'Codex CLI', version: '0.162.0' }])
		t.push(behind)
		t.stop()
		await flush()
		expect(t.stops.state).toHaveBeenCalled()
		expect(t.stops.notice).toHaveBeenCalled()
		expect(t.sink.notify).not.toHaveBeenCalled()
		t.push(quiet)
		expect(t.sink.set).not.toHaveBeenCalledWith(quiet)
	})

	it('does nothing in a window whose build has no engine updates', () => {
		const sink = { set: vi.fn(), notify: vi.fn(() => 'id'), openUpdates: vi.fn() }
		expect(() => connectEngineUpdates({}, sink)()).not.toThrow()
		expect(sink.set).not.toHaveBeenCalled()
	})
})

describe('a dialog on screen', () => {
	it('is told apart from a page with none', () => {
		const page = (found: boolean) =>
			({
				querySelector: (selector: string) =>
					found && selector.includes('[role="dialog"]') ? {} : null,
			}) as unknown as Document
		expect(modalDialogOpen(page(false))).toBe(false)
		expect(modalDialogOpen(page(true))).toBe(true)
	})
})
