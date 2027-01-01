/**
 * The macOS accessibility backend, proven without a Mac: the host's client
 * side, the adapter's views of a tree (refs that survive, outline, filters,
 * acting), the helper's build and the adapter's capabilities. A scripted fake
 * stands where the helper app answers; the helper itself is proven on a real
 * Mac.
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

vi.mock(import('node:fs'), async (importOriginal) => {
	const fs = await importOriginal()
	return {
		...fs,
		existsSync: (path: Parameters<typeof fs.existsSync>[0]) =>
			path === '/usr/bin/openssl' || fs.existsSync(path),
	}
})

vi.mock('../util/spawn.js', () => ({
	hasExecutable: async () => true,
	runCommand: async () => ({
		stdout: Buffer.alloc(0),
		stderr: '',
		exitCode: 0,
		timedOut: false,
		signal: null,
	}),
	runCommandOrThrow: async () => ({
		stdout: Buffer.from('{}'),
		stderr: '',
		exitCode: 0,
	}),
}))

import {
	SubprocessComputerUseHost,
	type SubprocessComputerUseHostOptions,
} from '../SubprocessComputerUseHost.js'
import {
	A11yError,
	type A11yProcess,
	MAC_HELPER_BUNDLE_ID,
	MacA11yHost,
	cgWindowId,
	createMacA11yHost,
	ensureMacHelper,
	macHelperPaths,
	macHelperSourceHash,
} from '../a11y/index.js'
import * as macHelper from '../a11y/macos-helper.js'
import {
	type LiveDraftTarget,
	type LiveVisualTarget,
	MacAxSurface,
	type MacPointerPreview,
} from '../adapters/darwin-ax.js'
import { DarwinAdapter, keyEventOf } from '../adapters/darwin.js'
import { ComputerUseOffError } from '../errors.js'
import {
	focusMacDraftAtPoint,
	prepareMacClearDraft,
	prepareMacTerminalDraft,
	readMacDraftBoundary,
	readMacHelperPermissions,
} from '../index.js'
import type { LiveButton, LiveInput, LiveModifier } from '../live-input.js'
import { PERSON_USED_TEXT } from '../presence/notice.js'
import { inCallScope } from '../util/call-scope.js'
import * as spawn from '../util/spawn.js'
import { FakeMonitor, baseState, makeLadder } from './foreground-fakes.js'

type Handler = (request: Record<string, unknown>) => Record<string, unknown>

/** A helper that answers each command from a table, and records what it was asked. */
class ScriptedHelper implements A11yProcess {
	readonly asked: Record<string, unknown>[] = []
	private line: ((line: string) => void) | undefined
	/** Requests of these commands wait for `answer`, as a helper still busy with them would. */
	private readonly held = new Map<string, Record<string, unknown>[]>()
	private readonly arrivals = new Map<string, (request: Record<string, unknown>) => void>()
	constructor(
		private readonly handlers: Record<string, Handler>,
		/** What the greeting says besides hello. */
		private readonly greeted: Record<string, unknown> = {},
	) {}
	/** A line with no id: what the helper says of itself. */
	say(message: Record<string, unknown>): void {
		this.line?.(JSON.stringify(message))
	}
	hold(cmd: string): void {
		this.held.set(cmd, [])
	}
	/** The next request of a command, once it is written. */
	arrival(cmd: string): Promise<Record<string, unknown>> {
		return new Promise((resolve) => this.arrivals.set(cmd, resolve))
	}
	/** Answers the oldest held request of `cmd` from its handler, now. */
	answer(cmd: string): void {
		const request = this.held.get(cmd)?.shift()
		if (request) this.reply(request)
	}
	write(text: string): void {
		const request = JSON.parse(text) as Record<string, unknown>
		const cmd = String(request.cmd)
		this.asked.push(request)
		this.arrivals.get(cmd)?.(request)
		this.arrivals.delete(cmd)
		const waiting = this.held.get(cmd)
		if (waiting) waiting.push(request)
		else queueMicrotask(() => this.reply(request))
	}
	private reply(request: Record<string, unknown>): void {
		const handler = this.handlers[String(request.cmd)]
		if (!handler) {
			this.line?.(
				JSON.stringify({
					id: request.id,
					ok: false,
					code: 'unknown_command',
				}),
			)
			return
		}
		try {
			this.line?.(JSON.stringify({ id: request.id, ok: true, ...handler(request) }))
		} catch (error) {
			const e = error as { code?: string; message?: string; check?: unknown }
			this.line?.(
				JSON.stringify({
					id: request.id,
					ok: false,
					code: e.code ?? 'error',
					message: e.message,
					...(e.check !== undefined ? { check: e.check } : {}),
				}),
			)
		}
	}
	onLine(handler: (line: string) => void): void {
		this.line = handler
		queueMicrotask(() => this.say({ ok: true, hello: true, version: 1, ...this.greeted }))
	}
	disconnect?: () => void
	onExit(handler: () => void): void {
		this.disconnect = handler
	}
	kill(): void {}
}

describe('verified macOS helper connection', () => {
	function fixture(handlers: Record<string, Handler> = {}) {
		const home = mkdtempSync(join(tmpdir(), 'mac-permissions-'))
		const env = { NAMZU_HOME: home }
		const paths = macHelperPaths(env, 'test')
		mkdirSync(dirname(paths.executable), { recursive: true })
		writeFileSync(paths.executable, 'binary')
		const reply = {
			accessibility: true,
			screenCapture: false,
			bundleId: MAC_HELPER_BUNDLE_ID,
			path: paths.bundle,
		}
		const helper = new ScriptedHelper({ permissions: () => reply, ...handlers })
		const ensure = vi.spyOn(macHelper, 'ensureMacHelper').mockResolvedValue(paths)
		const socket = vi.spyOn(macHelper, 'socketProcess').mockReturnValue(helper)
		const platform = process.platform
		Object.defineProperty(process, 'platform', { value: 'darwin' })
		onTestFinished(() => {
			Object.defineProperty(process, 'platform', { value: platform })
			ensure.mockRestore()
			socket.mockRestore()
			rmSync(home, { recursive: true, force: true })
		})
		return { env, paths, helper, reply, ensure, socket }
	}

	it('uses one connection, without prompting, and closes only that connection', async () => {
		const { env, paths, helper, ensure, socket } = fixture()
		await expect(readMacHelperPermissions({ env })).resolves.toEqual({
			bundle: paths.bundle,
			accessibility: true,
			screenCapture: false,
		})
		expect(ensure).toHaveBeenCalledExactlyOnceWith({ env })
		expect(socket).toHaveBeenCalledOnce()
		expect(helper.asked).toEqual([
			{ id: 1, cmd: 'permissions' },
			{ id: 0, cmd: 'quit' },
		])
	})

	it('tells of an older helper only while a permission is missing', async () => {
		const { env, reply, helper } = fixture()
		const older = vi.spyOn(macHelper, 'olderMacHelper').mockReturnValue(true)
		onTestFinished(() => older.mockRestore())
		await expect(readMacHelperPermissions({ env })).resolves.toMatchObject({ olderHelper: true })
		reply.screenCapture = true
		helper.asked.length = 0
		await expect(readMacHelperPermissions({ env })).resolves.not.toHaveProperty('olderHelper')
	})

	it.each([{ bundleId: 'other.app' }, { path: '/Other.app' }])(
		'rejects a reply from another app and releases the connection (%j)',
		async (other) => {
			const { env, reply, helper } = fixture()
			Object.assign(reply, other)
			await expect(readMacHelperPermissions({ env })).rejects.toMatchObject({
				code: 'helper_mismatch',
			})
			expect(helper.asked.at(-1)?.cmd).toBe('quit')
		},
	)

	it('refuses a link in place of the app before connecting', async () => {
		const { env, paths, socket } = fixture()
		rmSync(paths.bundle, { recursive: true })
		symlinkSync(paths.root, paths.bundle, 'junction')
		await expect(readMacHelperPermissions({ env })).rejects.toMatchObject({
			code: 'helper_mismatch',
		})
		expect(socket).not.toHaveBeenCalled()
	})

	it('distinguishes disabled, missing tools and no desktop session, and allows a retry', async () => {
		const { env, ensure, socket } = fixture()
		await expect(
			readMacHelperPermissions({ env: { ...env, NAMZU_COMPUTER_USE_A11Y: 'off' } }),
		).rejects.toMatchObject({ code: 'disabled' })
		expect(ensure).not.toHaveBeenCalled()
		ensure.mockRejectedValueOnce(new A11yError('no_compiler', 'no tools'))
		await expect(readMacHelperPermissions({ env })).rejects.toMatchObject({ code: 'no_compiler' })
		expect(socket).not.toHaveBeenCalled()
		socket.mockImplementationOnce(() => {
			throw new Error('no desktop session')
		})
		await expect(readMacHelperPermissions({ env })).rejects.toMatchObject({ code: 'unavailable' })
		await expect(readMacHelperPermissions({ env })).resolves.toMatchObject({ accessibility: true })
	})

	describe('live draft focus', () => {
		function focusFixture(press = true) {
			vi.useFakeTimers()
			onTestFinished(() => {
				vi.useRealTimers()
			})
			const controller = new AbortController()
			const target = {
				token: '12345678-1234-1234-1234-123456789abc',
				x: -20.25,
				y: 57.5,
				hwnd: 15,
				pid: 123,
				app: 'TextEdit',
				press,
			}
			const summary = { stamp: 'a'.repeat(64), atEnd: false, boundary: 'word' }
			const receipt = { ...summary, hwnd: target.hwnd, pid: target.pid, pressed: press }
			const prepare = vi.fn(() => target)
			const commit = vi.fn(() => receipt)
			const connection = fixture({
				prepare_draft_focus: prepare,
				commit_draft_focus: commit,
			})
			connection.reply.screenCapture = true
			const current = vi.fn(() => true)
			const preview = vi.fn(async (_point: { x: number; y: number }) => true)
			const input = {
				app: target.app,
				x: -40.5,
				y: 115,
				expiresAt: Date.now() + 5000,
				current,
				preview,
			}
			const run = (overrides: Record<string, unknown> = {}) =>
				focusMacDraftAtPoint(
					{ ...input, ...overrides },
					{ env: connection.env, signal: controller.signal },
				)
			return {
				...connection,
				controller,
				input,
				run,
				preview,
				current,
				prepare,
				commit,
				target,
				receipt,
				summary,
			}
		}

		it.each([true, false])(
			'confirms focus on one connection with press=%s and no text',
			async (press) => {
				const { target, receipt, summary, input, preview, run, helper, socket } =
					focusFixture(press)
				const { x, y, app, expiresAt } = input
				const point = { x: target.x, y: target.y }
				preview.mockImplementation(async (position) => {
					expect(position).toEqual(point)
					expect(helper.asked.at(-1)?.cmd).toBe('prepare_draft_focus')
					position.x = 0
					return true
				})
				Object.assign(receipt, { value: 'private' })
				await expect(run()).resolves.toEqual({
					...point,
					...summary,
					pressed: press,
					// The window the check verified: the text goes to no other.
					hwnd: target.hwnd,
					pid: target.pid,
				})
				expect(socket).toHaveBeenCalledOnce()
				expect(preview).toHaveBeenCalledTimes(press ? 1 : 0)
				expect(helper.asked).toEqual([
					{ id: 1, cmd: 'permissions' },
					{ id: 2, cmd: 'prepare_draft_focus', version: 1, x, y, app, expiresAt },
					{ id: 3, cmd: 'commit_draft_focus', version: 1, token: target.token },
					{ id: 0, cmd: 'quit' },
				])
			},
		)

		it('passes on that a drawn editor needs a review', async () => {
			const { run, receipt, summary, target } = focusFixture(false)
			Object.assign(receipt, { review: true })
			await expect(run()).resolves.toEqual({
				...summary,
				x: target.x,
				y: target.y,
				pressed: false,
				review: true,
				hwnd: target.hwnd,
				pid: target.pid,
			})
		})

		it('rejects invalid or expired requests before opening a helper', async () => {
			const { current, controller, run, ensure } = focusFixture()
			for (const override of [
				{ text: 'private' },
				{ x: Number.NaN },
				{ y: 131073 },
				{ app: 'Editor\n' },
				{ expiresAt: Date.now() },
				{ expiresAt: Date.now() + 5001 },
				{ expiresAt: Date.now() + 1.5 },
				{ preview: undefined },
				{ current: undefined },
			])
				await expect(run(override)).rejects.toMatchObject({ code: 'bad_request' })
			current.mockReturnValueOnce(false)
			await expect(run()).rejects.toBeInstanceOf(A11yError)
			controller.abort()
			await expect(run()).rejects.toBeInstanceOf(A11yError)
			expect(ensure).not.toHaveBeenCalled()
		})

		it.each(['accessibility', 'screenCapture'] as const)(
			'requires verified %s before preparing',
			async (permission) => {
				const { run, reply, helper } = focusFixture()
				reply[permission] = false
				await expect(run()).rejects.toBeInstanceOf(A11yError)
				expect(helper.asked.map((r) => r.cmd)).toEqual(['permissions', 'quit'])
			},
		)

		it.each([
			{ token: 'bad' },
			{ app: 'Another' },
			{ press: 1 },
			{ x: null },
			{ y: 131073 },
			{ hwnd: 0 },
			{ hwnd: 1.5 },
			{ pid: 0x80000000 },
		])('rejects an invalid prepared target before preview %#', async (patch) => {
			const { run, target, preview, helper } = focusFixture()
			Object.assign(target, patch)
			await expect(run()).rejects.toMatchObject({ code: 'bad_reply' })
			expect(preview).not.toHaveBeenCalled()
			expect(helper.asked.map((r) => r.cmd)).toEqual(['permissions', 'prepare_draft_focus', 'quit'])
		})

		it.each(['refused', 'cancelled', 'revoked', 'disconnected', 'wall clock', 'monotonic clock'])(
			'does not confirm or reconnect when the preview is %s',
			async (mode) => {
				const { run, preview, current, helper, socket, controller, commit } = focusFixture()
				preview.mockImplementation(async () => {
					if (mode === 'cancelled') {
						controller.abort()
						return new Promise<boolean>(() => {})
					}
					if (mode === 'revoked') current.mockReturnValue(false)
					if (mode === 'disconnected') helper.disconnect?.()
					if (mode === 'wall clock') vi.setSystemTime(Date.now() + 5000)
					if (mode === 'monotonic clock') {
						const now = Date.now()
						vi.advanceTimersByTime(5000)
						vi.setSystemTime(now)
					}
					return mode !== 'refused'
				})
				await expect(run()).rejects.toBeInstanceOf(A11yError)
				expect(preview).toHaveBeenCalledOnce()
				expect(commit).not.toHaveBeenCalled()
				expect(socket).toHaveBeenCalledOnce()
			},
		)

		it.each([
			{ hwnd: 17 },
			{ pid: 999 },
			{ pressed: false },
			{ pressed: 1 },
			{ stamp: 'x' },
			{ atEnd: 0 },
			{ boundary: 'unknown' },
			{ review: false },
			{ review: 1 },
		])('rejects mismatched focus evidence without retry %#', async (patch) => {
			// Without a press the receipt says so; a patch of that flag is the mismatch only for a press.
			for (const press of 'pressed' in patch ? [true] : [true, false]) {
				const { run, receipt, commit, helper } = focusFixture(press)
				Object.assign(receipt, patch)
				// After a press the evidence cannot say nothing happened: the press may have reached the window.
				await expect(run()).rejects.toMatchObject(
					press ? { code: 'draft_press_unconfirmed', check: 'after_press' } : { code: 'bad_reply' },
				)
				expect(commit).toHaveBeenCalledOnce()
				expect(helper.asked.at(-1)?.cmd).toBe('quit')
			}
		})

		it.each(['prepare', 'commit'])(
			'rechecks permission at the socket write for %s',
			async (phase) => {
				const { run, helper, current, preview } = focusFixture()
				current.mockImplementation(() => {
					if (
						phase === 'prepare'
							? helper.asked.at(-1)?.cmd === 'permissions'
							: preview.mock.calls.length
					)
						queueMicrotask(() => current.mockReturnValue(false))
					return true
				})
				await expect(run()).rejects.toMatchObject({ code: 'aborted' })
				expect(helper.asked.map((r) => r.cmd)).toEqual(
					phase === 'prepare'
						? ['permissions', 'quit']
						: ['permissions', 'prepare_draft_focus', 'quit'],
				)
			},
		)

		it('discards the boundary if authorization lapses during the press', async () => {
			const { run, current, commit, receipt } = focusFixture()
			commit.mockImplementation(() => {
				current.mockReturnValue(false)
				return receipt
			})
			await expect(run()).rejects.toMatchObject({
				code: 'draft_press_unconfirmed',
				check: 'after_press',
			})
			expect(commit).toHaveBeenCalledOnce()
		})

		it('passes on the helper refusal and the check that made it, before or after the press', async () => {
			for (const [code, check] of [
				['draft_press_unconfirmed', 'focus_timeout'],
				['draft_boundary_unverified', 'not_focused'],
				['target_changed', 'surface_changed'],
			] as const) {
				const { run, commit, helper } = focusFixture()
				commit.mockImplementation(() => {
					throw Object.assign(new Error('no'), { code, check })
				})
				const error = await run().catch((e: unknown) => e)
				expect(error).toBeInstanceOf(A11yError)
				expect(error).toMatchObject({ code, check })
				// Nothing is pressed or committed again.
				expect(commit).toHaveBeenCalledOnce()
				expect(helper.asked.filter((r) => r.cmd === 'commit_draft_focus')).toHaveLength(1)
			}
		})

		it('refuses a named app the window at the point does not belong to, before any preview', async () => {
			const { run, prepare, preview, commit } = focusFixture()
			prepare.mockImplementation(() => {
				throw Object.assign(new Error('no'), {
					code: 'draft_owner_mismatch',
					check: 'owner_name',
				})
			})
			await expect(run()).rejects.toMatchObject({
				code: 'draft_owner_mismatch',
				check: 'owner_name',
			})
			expect(preview).not.toHaveBeenCalled()
			expect(commit).not.toHaveBeenCalled()
		})

		it('keeps a check only in its fixed form', async () => {
			for (const check of ['Not Valid', 'owner name', 'a'.repeat(33), 'x9', 42, '']) {
				const { run, prepare } = focusFixture()
				prepare.mockImplementation(() => {
					throw Object.assign(new Error('no'), { code: 'draft_boundary_unverified', check })
				})
				const error = await run().catch((e: unknown) => e)
				expect(error).toMatchObject({ code: 'draft_boundary_unverified' })
				expect((error as A11yError).check).toBeUndefined()
			}
		})

		it.each([true, false])(
			'calls a lost answer after the commit went out unconfirmed only when it pressed (press=%s)',
			async (press) => {
				const { run, commit, helper, receipt } = focusFixture(press)
				commit.mockImplementation(() => {
					// The connection ends while the helper works on the commit: its answer never arrives.
					helper.disconnect?.()
					return receipt
				})
				await expect(run()).rejects.toMatchObject(
					press
						? { code: 'draft_press_unconfirmed', check: 'after_press' }
						: { code: 'helper_exited' },
				)
				expect(commit).toHaveBeenCalledOnce()
			},
		)
	})

	describe('live Terminal drafts', () => {
		const request = { x: -100.5, y: 900.75, text: '  Selam dünya!  ' }
		const target = {
			token: '12345678-1234-1234-1234-123456789abc',
			hwnd: 15,
			pid: 123,
			x: -50.25,
			y: 450.375,
			app: 'Terminal',
		}
		const signal = () => new AbortController().signal
		function draftFixture(handlers: Record<string, Handler> = {}) {
			const connection = fixture(handlers)
			connection.reply.screenCapture = true
			return connection
		}
		function visibleTerminal(refused = false) {
			const check = vi.spyOn(spawn, 'runCommand').mockResolvedValue({
				exitCode: 0,
				stdout: Buffer.from(
					'/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal\n',
				),
				stderr: '',
				timedOut: false,
				signal: null,
			})
			onTestFinished(() => check.mockRestore())
			const controller = new AbortController()
			const state = {
				allowed: true,
				focused: false,
				verified: true,
				revision: 12,
				escapes: 0,
				permit: { ...target },
				before: () => {},
				after: () => {},
				onRead: () => {},
			}
			const win = {
				hwnd: target.hwnd,
				pid: target.pid,
				process: 'Terminal',
				title: 'Private',
				x: -400,
				y: 500,
				width: 400,
				height: 500,
				z: 1,
			}
			const covering = { ...win, hwnd: 26, pid: 987, process: 'Editor', x: 0, z: 0 }
			const current = draftFixture({
				windows: () => ({
					windows: [
						{ ...win, focused: state.focused },
						{ ...covering, focused: !state.focused },
					],
				}),
				presence: () => {
					if (!state.focused && check.mock.calls.length) state.before()
					const w = state.focused ? win : covering
					return {
						front: { windowId: w.hwnd, pid: w.pid, app: w.process },
						escapes: state.escapes,
						inputRevision: state.revision,
					}
				},
				focus: ({ verifyOnly }) => {
					if (!verifyOnly) {
						state.focused = true
						state.after()
					}
					return { focusedId: !verifyOnly || state.verified ? win.hwnd : null }
				},
				prepare_terminal_draft: () =>
					refused ? { ok: false, code: 'terminal_draft_unverified' } : state.permit,
				draft_boundary: () => {
					state.onRead()
					return refused
						? { ok: false, code: 'unknown_command' }
						: { atEnd: true, boundary: 'word', stamp: 'a'.repeat(64), value: 'private' }
				},
			})
			const prepare = () =>
				prepareMacTerminalDraft(
					{ ...request, focusIfNeeded: () => state.allowed },
					{ env: current.env, signal: controller.signal },
				)
			const read = () =>
				readMacDraftBoundary(
					{ x: request.x, y: request.y, app: 'Terminal', focusIfNeeded: () => state.allowed },
					{ env: current.env, signal: controller.signal },
				)
			return { ...current, state, win, covering, controller, check, prepare, read }
		}
		it.each([true, false])(
			'verifies the same Terminal before and after reading a prose boundary (focused=%s)',
			async (focused) => {
				const { read, state, helper, socket } = visibleTerminal()
				state.focused = focused
				await expect(read()).resolves.toEqual({
					atEnd: true,
					boundary: 'word',
					stamp: 'a'.repeat(64),
				})
				expect(socket).toHaveBeenCalledOnce()
				const calls = helper.asked
				expect(calls.filter((r) => r.cmd === 'focus').map((r) => r.verifyOnly)).toEqual(
					focused ? [] : [undefined, true],
				)
				expect(calls.slice(-4).map((r) => r.cmd)).toEqual([
					'draft_boundary',
					'windows',
					'presence',
					'quit',
				])
				expect(calls.at(-4)).toEqual({
					id: expect.any(Number),
					cmd: 'draft_boundary',
					version: 1,
					x: request.x,
					y: request.y,
					app: 'Terminal',
				})
				expect(
					calls.every((r) =>
						['permissions', 'windows', 'presence', 'focus', 'draft_boundary', 'quit'].includes(
							String(r.cmd),
						),
					),
				).toBe(true)
			},
		)
		it.each(['ordinary input', 'missing signal', 'invalid point', 'no screen capture'])(
			'never raises a window for an ineligible prose request (%s)',
			async (mode) => {
				const { env, helper, reply } = visibleTerminal()
				if (mode === 'no screen capture') reply.screenCapture = false
				await expect(
					readMacDraftBoundary(
						{
							x: mode === 'invalid point' ? Number.NaN : request.x,
							y: request.y,
							app: mode === 'ordinary input' ? 'TextEdit' : 'Terminal',
							focusIfNeeded: () => true,
						},
						{ env, signal: mode === 'missing signal' ? undefined : signal() },
					),
				).rejects.toBeInstanceOf(A11yError)
				expect(helper.asked.map(({ cmd }) => cmd)).toEqual(['permissions', 'quit'])
			},
		)
		it.each([
			'covered',
			'revoked',
			'interrupted',
			'helper unsupported',
			'moved',
			'typing',
			'late revocation',
		])('discards a Terminal prose boundary without preparing an insertion on %s', async (mode) => {
			const { read, state, helper, win, covering, controller } = visibleTerminal(
				mode === 'helper unsupported',
			)
			if (mode === 'covered') covering.x = win.x
			if (mode === 'revoked') state.allowed = false
			if (mode === 'interrupted') state.after = () => controller.abort()
			state.onRead = () => {
				if (mode === 'moved') win.x++
				if (mode === 'typing') state.revision++
				if (mode === 'late revocation') state.allowed = false
			}
			await expect(read()).rejects.toBeInstanceOf(A11yError)
			const calls = helper.asked.map(({ cmd }) => cmd)
			expect(calls.at(-1)).toBe('quit')
			expect(calls.filter((cmd) => cmd === 'draft_boundary')).toHaveLength(
				['covered', 'revoked', 'interrupted'].includes(mode) ? 0 : 1,
			)
			expect(
				calls.some((cmd) =>
					[
						'click',
						'type',
						'key',
						'act',
						'prepare_terminal_draft',
						'insert_terminal_draft',
					].includes(String(cmd)),
				),
			).toBe(false)
		})
		it('raises only the visible authorized window, verifies it and leaves insertion for review', async () => {
			const { prepare, check, helper } = visibleTerminal()
			const grant = await prepare()
			expect(check).toHaveBeenCalledExactlyOnceWith(
				'/bin/ps',
				['-ww', '-p', '123', '-o', 'comm='],
				expect.any(Object),
			)
			expect(helper.asked.filter((r) => r.cmd === 'focus')).toEqual([
				{ id: expect.any(Number), cmd: 'focus', hwnd: target.hwnd, token: expect.any(Number) },
				{
					id: expect.any(Number),
					cmd: 'focus',
					hwnd: target.hwnd,
					verifyOnly: true,
					token: expect.any(Number),
				},
			])
			expect(helper.asked.at(-1)).toEqual({
				id: expect.any(Number),
				cmd: 'prepare_terminal_draft',
				version: 1,
				...request,
			})
			expect(JSON.stringify(helper.asked.slice(0, -1))).not.toContain(request.text)
			expect(
				helper.asked.some((r) =>
					['click', 'type', 'key', 'act', 'insert_terminal_draft'].includes(String(r.cmd)),
				),
			).toBe(false)
			await grant.close()
		})
		it('never reactivates an already focused Terminal', async () => {
			const { prepare, state, check, helper } = visibleTerminal()
			state.focused = true
			const grant = await prepare()
			expect(check).not.toHaveBeenCalled()
			expect(helper.asked.some((r) => r.cmd === 'focus')).toBe(false)
			await grant.close()
		})
		it('stops after a native prompt refusal even when the requested window did focus', async () => {
			const { prepare, helper } = visibleTerminal(true)
			await expect(prepare()).rejects.toMatchObject({ code: 'terminal_draft_unverified' })
			expect(helper.asked.slice(-2).map(({ cmd }) => cmd)).toEqual([
				'prepare_terminal_draft',
				'quit',
			])
		})
		it.each([
			'revoked',
			'cancelled',
			'covered',
			'ambiguous',
			'identity',
			'input',
			'escape',
			'moved',
			'pid',
			'focus lost',
			'late input',
			'late revocation',
			'wrong permit',
		])('never inserts or retries a focused draft on %s', async (failure) => {
			const { state, win, covering, check, prepare, helper, controller } = visibleTerminal()
			if (failure === 'covered' || failure === 'ambiguous') {
				covering.x = win.x
				if (failure === 'ambiguous') covering.z = win.z
			}
			if (failure === 'identity')
				check.mockResolvedValueOnce({
					exitCode: 0,
					stdout: Buffer.from('/Other/Terminal'),
					stderr: '',
					timedOut: false,
					signal: null,
				})
			if (failure === 'input')
				state.before = () => {
					state.revision++
				}
			if (failure === 'escape')
				state.before = () => {
					state.escapes++
				}
			if (failure === 'revoked')
				state.before = () => {
					state.allowed = false
				}
			if (failure === 'cancelled') state.before = () => controller.abort()
			if (failure === 'moved')
				state.after = () => {
					win.x++
				}
			if (failure === 'pid')
				state.after = () => {
					win.pid++
				}
			if (failure === 'focus lost') state.verified = false
			if (failure === 'late input')
				state.after = () => {
					state.revision++
				}
			if (failure === 'late revocation')
				state.after = () => {
					state.allowed = false
				}
			if (failure === 'wrong permit') state.permit.hwnd++
			await expect(prepare()).rejects.toBeInstanceOf(A11yError)
			const calls = helper.asked
			expect(calls.at(-1)?.cmd).toBe('quit')
			const attempted = [
				'moved',
				'pid',
				'focus lost',
				'late input',
				'late revocation',
				'wrong permit',
			].includes(failure)
			expect(calls.filter((r) => r.cmd === 'focus' && !r.verifyOnly)).toHaveLength(
				attempted ? 1 : 0,
			)
			expect(calls.filter((r) => r.cmd === 'prepare_terminal_draft')).toHaveLength(
				failure === 'wrong permit' ? 1 : 0,
			)
			expect(
				calls.some((r) =>
					['click', 'type', 'key', 'act', 'insert_terminal_draft'].includes(String(r.cmd)),
				),
			).toBe(false)
		})
		it('clears the reviewed field once without reading or sending text', async () => {
			const input = { x: 300, y: 100, app: 'Editor' }
			const { env, helper } = draftFixture({
				prepare_clear_draft: () => ({ ...target, app: 'Editor', characters: 12, text: 'private' }),
				clear_draft: () => ({ done: true, verified: true }),
			})
			const grant = await prepareMacClearDraft(input, { env })
			expect(grant.characters).toBe(12)
			expect(grant).not.toHaveProperty('text')
			expect(helper.asked[1]).toEqual({ id: 2, cmd: 'prepare_clear_draft', version: 1, ...input })
			expect(helper.asked).toHaveLength(2)
			const verified = grant.clear(signal())
			await expect(grant.clear(signal())).rejects.toMatchObject({ code: 'closed' })
			await expect(verified).resolves.toBe(true)
			expect(helper.asked.slice(2)).toEqual([
				{ id: 3, cmd: 'clear_draft', version: 1, token: target.token },
				{ id: 0, cmd: 'quit' },
			])
		})
		it.each([{ characters: 0 }, { characters: 2001 }, { app: 'Other' }, { token: 'bad' }])(
			'rejects an unverifiable clear preview %j',
			async (patch) => {
				const { env, helper } = draftFixture({
					prepare_clear_draft: () => ({ ...target, app: 'Editor', characters: 20, ...patch }),
				})
				await expect(
					prepareMacClearDraft({ x: 30, y: 24, app: 'Editor' }, { env }),
				).rejects.toMatchObject({ code: 'bad_reply' })
				expect(helper.asked.map((r) => r.cmd)).toEqual([
					'permissions',
					'prepare_clear_draft',
					'quit',
				])
			},
		)
		it('never requests a terminal clear or commits a cancelled clear', async () => {
			const { env, helper } = draftFixture({
				prepare_clear_draft: () => ({ ...target, app: 'Editor', characters: 20 }),
			})
			await expect(
				prepareMacClearDraft({ x: 30, y: 24, app: 'Terminal' }, { env }),
			).rejects.toMatchObject({ code: 'bad_request' })
			const grant = await prepareMacClearDraft({ x: 30, y: 24, app: 'Editor' }, { env })
			await grant.close()
			await expect(grant.clear(signal())).rejects.toMatchObject({ code: 'closed' })
			expect(helper.asked.map((r) => r.cmd)).toEqual(['permissions', 'prepare_clear_draft', 'quit'])
		})
		it('reads only the caret status without returning field contents', async () => {
			const summary = { atEnd: true, boundary: 'word', stamp: 'a'.repeat(64) }
			const { env, helper } = draftFixture({
				draft_boundary: () => ({ ...summary, value: 'private' }),
			})
			const input = { x: 125, y: 52, app: 'TextEdit' }
			expect(await readMacDraftBoundary(input, { env })).toEqual(summary)
			expect(helper.asked[1]).toEqual({ id: 2, cmd: 'draft_boundary', version: 1, ...input })
			expect(helper.asked.map((r) => r.cmd)).toEqual(['permissions', 'draft_boundary', 'quit'])
		})
		it.each([{ stamp: 'x' }, { boundary: 'secret' }, { atEnd: 0 }])(
			'fails closed for an invalid insertion point (%j)',
			async (patch) => {
				const { env } = draftFixture({
					draft_boundary: () => ({
						atEnd: true,
						boundary: 'word',
						stamp: 'a'.repeat(64),
						...patch,
					}),
				})
				await expect(
					readMacDraftBoundary({ x: 2, y: 3, app: 'TextEdit' }, { env }),
				).rejects.toMatchObject({ code: 'bad_reply' })
			},
		)
		it('refuses a changed Terminal insertion point before review', async () => {
			const { env, helper } = draftFixture({
				prepare_terminal_draft: () => target,
				draft_boundary: () => ({ atEnd: true, boundary: 'word', stamp: 'a'.repeat(64) }),
			})
			await expect(
				prepareMacTerminalDraft(
					{ ...request, stamp: 'b'.repeat(64), focusIfNeeded: () => true },
					{ env, signal: signal() },
				),
			).rejects.toMatchObject({ code: 'target_changed' })
			expect(helper.asked.some((r) => r.cmd === 'focus' || r.cmd === 'windows')).toBe(false)
			expect(helper.asked.some((r) => r.cmd === 'insert_terminal_draft')).toBe(false)
		})
		it.each(['literal', 'prose', 'changed', 'unstamped'])(
			'only previews a mid-line Terminal draft with a matching literal stamp (%s)',
			async (mode) => {
				const stamp = 'a'.repeat(64)
				const { env, helper } = draftFixture({
					prepare_terminal_draft: () => target,
					draft_boundary: () => ({ atEnd: false, boundary: 'word', stamp }),
				})
				const grant = prepareMacTerminalDraft(
					{
						...request,
						stamp: mode === 'unstamped' ? undefined : mode === 'changed' ? 'b'.repeat(64) : stamp,
						literal: mode === 'prose' ? undefined : true,
						focusIfNeeded: () => true,
					},
					{ env, signal: signal() },
				)
				if (mode === 'literal') await (await grant).close()
				else
					await expect(grant).rejects.toMatchObject({
						code: mode === 'unstamped' ? 'bad_request' : 'target_changed',
					})
				expect(helper.asked.map((r) => r.cmd)).toEqual(
					mode === 'unstamped'
						? []
						: ['permissions', 'prepare_terminal_draft', 'draft_boundary', 'quit'],
				)
			},
		)

		it.each(['same', 'changed', 'other app', 'unstamped', 'invalid app'])(
			'binds a drawn editor to its app and focus stamp (%s)',
			async (mode) => {
				const stamp = 'a'.repeat(64)
				const { env, helper } = draftFixture({
					prepare_terminal_draft: () => ({
						...target,
						app: mode === 'other app' ? 'Other' : 'Canvas',
					}),
					draft_boundary: () => ({ atEnd: false, boundary: 'empty', stamp }),
					insert_terminal_draft: () => ({ done: true, verified: true }),
				})
				const prepared = prepareMacTerminalDraft(
					{
						...request,
						app: mode === 'invalid app' ? ' Canvas' : 'Canvas',
						...(mode === 'unstamped'
							? {}
							: { stamp: mode === 'changed' ? 'b'.repeat(64) : stamp, literal: true as const }),
					},
					{ env, signal: signal() },
				)
				if (mode === 'same') {
					expect(await (await prepared).insert(signal())).toBe(true)
					const { x, y } = request
					expect(helper.asked.slice(1, 3)).toEqual([
						{ id: 2, cmd: 'prepare_terminal_draft', version: 1, ...request, app: 'Canvas' },
						{ id: 3, cmd: 'draft_boundary', version: 1, x, y, app: 'Canvas', review: true },
					])
				} else
					await expect(prepared).rejects.toMatchObject({
						code:
							mode === 'changed'
								? 'target_changed'
								: mode === 'other app'
									? 'bad_reply'
									: 'bad_request',
					})
				expect(helper.asked.filter((r) => r.cmd === 'insert_terminal_draft')).toHaveLength(
					mode === 'same' ? 1 : 0,
				)
			},
		)

		it.each([true, false])(
			'previews then inserts exactly once with verified=%s',
			async (verified) => {
				const { helper, env, socket } = draftFixture({
					prepare_terminal_draft: () => target,
					insert_terminal_draft: () => ({ done: true, verified }),
				})
				const input = { ...request }
				const draft = await prepareMacTerminalDraft(input, { env })
				expect(draft).toMatchObject({ x: target.x, y: target.y })
				expect(helper.asked).toEqual([
					{ id: 1, cmd: 'permissions' },
					{ id: 2, cmd: 'prepare_terminal_draft', version: 1, ...request },
				])
				input.text = 'changed'
				const first = draft.insert(signal())
				await expect(draft.insert(signal())).rejects.toMatchObject({ code: 'closed' })
				await expect(first).resolves.toBe(verified)
				await draft.close()
				expect(helper.asked.slice(2)).toEqual([
					{
						id: 3,
						cmd: 'insert_terminal_draft',
						version: 1,
						token: target.token,
						text: request.text,
					},
					{ id: 0, cmd: 'quit' },
				])
				expect(socket).toHaveBeenCalledOnce()
			},
		)

		it('refuses invalid coordinates and nonliteral text before starting the helper', async () => {
			const { ensure, env } = draftFixture()
			for (const text of [
				'',
				'   ',
				`${'🙂'.repeat(120)}a`,
				'two\nlines',
				'a\tb',
				'a\rb',
				'a\u200db',
				'a\u034fb',
				'a\u00a0b',
				'a\u2028b',
				'a\u2029b',
				'a\ue000b',
				'a\ud800b',
				...Array.from('!/#@?$>-`', (prefix) => `  ${prefix}test`),
			]) {
				await expect(prepareMacTerminalDraft({ ...request, text }, { env })).rejects.toMatchObject({
					code: 'bad_request',
				})
			}
			for (const point of [
				{ x: Number.NaN },
				{ y: Number.POSITIVE_INFINITY },
				{ x: -131073 },
				{ y: 131073 },
			]) {
				await expect(
					prepareMacTerminalDraft({ ...request, ...point }, { env }),
				).rejects.toMatchObject({
					code: 'bad_request',
				})
			}
			await expect(
				prepareMacTerminalDraft(request, { env, signal: AbortSignal.abort() }),
			).rejects.toMatchObject({ name: 'AbortError' })
			expect(ensure).not.toHaveBeenCalled()
		})

		it.each([
			{ path: '/Other.app' },
			{ bundleId: 'unrelated' },
			{ accessibility: false },
			{ screenCapture: false },
		])('keeps draft text from an unverified or disabled helper (%j)', async (patch) => {
			const { env, reply, helper } = draftFixture()
			Object.assign(reply, patch)
			await expect(prepareMacTerminalDraft(request, { env })).rejects.toBeInstanceOf(A11yError)
			expect(helper.asked.map(({ cmd }) => cmd)).toEqual(['permissions', 'quit'])
		})

		it.each([
			{ token: 'bad' },
			{ hwnd: 0 },
			{ hwnd: '15' },
			{ pid: 1.5 },
			{ app: 'Other' },
			{ x: 131073 },
			{ y: null },
			{ ok: false, code: 'unknown_command' },
		])('closes after an unsupported or malformed preview (%j)', async (patch) => {
			const { env, helper } = draftFixture({
				prepare_terminal_draft: () => ({ ...target, ...patch }),
			})
			await expect(prepareMacTerminalDraft(request, { env })).rejects.toBeInstanceOf(A11yError)
			expect(helper.asked.map(({ cmd }) => cmd)).toEqual([
				'permissions',
				'prepare_terminal_draft',
				'quit',
			])
		})

		it.each([
			{ done: true },
			{ done: false, verified: true },
			{ done: true, verified: 1 },
			{ ok: false, code: 'op_timeout' },
		])('never repeats or falls back after an uncertain insertion (%j)', async (reply) => {
			const { env, helper } = draftFixture({
				prepare_terminal_draft: () => target,
				insert_terminal_draft: () => reply,
			})
			const draft = await prepareMacTerminalDraft(request, { env })
			await expect(draft.insert(signal())).rejects.toBeInstanceOf(A11yError)
			await expect(draft.insert(signal())).rejects.toMatchObject({ code: 'closed' })
			expect(helper.asked.map(({ cmd }) => cmd)).toEqual([
				'permissions',
				'prepare_terminal_draft',
				'insert_terminal_draft',
				'quit',
			])
		})

		it.each(['closed', 'turn aborted', 'insert aborted', 'helper exited'])(
			'does not send the token when the preview is %s',
			async (why) => {
				const { env, helper, socket } = draftFixture({ prepare_terminal_draft: () => target })
				const turn = new AbortController()
				const attempt = new AbortController()
				const draft = await prepareMacTerminalDraft(
					{ ...request, text: '🙂'.repeat(120) },
					{ env, signal: turn.signal },
				)
				if (why === 'closed') await draft.close()
				if (why === 'turn aborted') turn.abort()
				if (why === 'helper exited') helper.disconnect?.()
				const inserting = draft.insert(attempt.signal)
				if (why === 'insert aborted') attempt.abort()
				await expect(inserting).rejects.toBeInstanceOf(A11yError)
				await expect(draft.insert(signal())).rejects.toMatchObject({ code: 'closed' })
				expect(helper.asked.map(({ cmd }) => cmd)).toEqual([
					'permissions',
					'prepare_terminal_draft',
					...(why === 'helper exited' ? [] : ['quit']),
				])
				expect(socket).toHaveBeenCalledOnce()
			},
		)

		it('discards a late confirmation after cancellation without sending again', async () => {
			const turn = new AbortController()
			const { env, helper } = draftFixture({
				prepare_terminal_draft: () => target,
				insert_terminal_draft: () => {
					queueMicrotask(() => turn.abort())
					return { done: true, verified: true }
				},
			})
			const draft = await prepareMacTerminalDraft(request, { env, signal: turn.signal })
			await expect(draft.insert(signal())).rejects.toMatchObject({ name: 'AbortError' })
			await expect(draft.insert(signal())).rejects.toMatchObject({ code: 'closed' })
			expect(helper.asked.map(({ cmd }) => cmd)).toEqual([
				'permissions',
				'prepare_terminal_draft',
				'insert_terminal_draft',
				'quit',
			])
		})
	})
})

const fp = (id: string, extra: Record<string, unknown> = {}) => ({
	runtimeId: `7:${id}`,
	automationId: '',
	role: 'AXButton',
	nameHash: id,
	parentPath: '',
	ordinal: 0,
	processStart: 1000,
	...extra,
})

function node(
	index: number,
	parent: number,
	role: string,
	name: string,
	extra: Record<string, unknown> = {},
) {
	return {
		index,
		parent,
		depth: parent < 0 ? 0 : 1,
		role,
		name,
		rect: [10 * index, 20, 100, 30],
		enabled: true,
		offscreen: false,
		focused: false,
		actions: [],
		fp: fp(String(index), { role }),
		...extra,
	}
}

const WINDOWS = [
	{
		hwnd: 501,
		pid: 7,
		process: 'TextEdit',
		title: 'Untitled',
		x: 100,
		y: 100,
		width: 1200,
		height: 800,
		minimized: false,
		focused: true,
		z: 0,
	},
	{
		hwnd: 502,
		pid: 8,
		process: 'Finder',
		title: 'Documents',
		x: 0,
		y: 0,
		width: 800,
		height: 600,
		minimized: false,
		focused: false,
		z: 1,
	},
]

function setup(
	handlers: Record<string, Handler>,
	verifyPointerOwner = false,
	liveVisualTarget?: () => LiveVisualTarget | undefined,
	previewPointer?: MacPointerPreview,
	liveDraftTarget?: () => LiveDraftTarget | undefined,
) {
	const helper = new ScriptedHelper({
		windows: () => ({ windows: WINDOWS }),
		// The front window at the point, as the window server would name it.
		live_target: ({ x, y }) => {
			const at = WINDOWS.find(
				(w) =>
					Number(x) >= w.x &&
					Number(y) >= w.y &&
					Number(x) < w.x + w.width &&
					Number(y) < w.y + w.height,
			)
			return {
				window: at ? { hwnd: at.hwnd, pid: at.pid, apps: [at.process], surface: false } : null,
			}
		},
		focus: () => ({ focusedId: 501 }),
		seq: () => ({ seq: 4 }),
		...handlers,
	})
	const host = new MacA11yHost({ spawnHelper: () => helper })
	const onPointer = vi.fn()
	const surface = new MacAxSurface({
		host,
		verifyPointerOwner,
		liveVisualTarget,
		previewPointer,
		liveDraftTarget,
		onPointer,
		scale: async () => 2,
		keyEvent: keyEventOf,
		wait: async () => undefined,
	})
	return { helper, host, surface, onPointer }
}

describe('live keys and wheel input from a voice session', () => {
	const front = { windowId: 501, pid: 42, app: 'Notes' }
	async function prepare(
		handlers: Record<string, Handler> = {},
		options: Pick<SubprocessComputerUseHostOptions, 'allowed'> = {},
	) {
		const monitor = new FakeMonitor()
		const { ladder } = makeLadder({ monitor })
		const { helper, host } = setup({
			displays: () => ({
				displays: [{ x: 0, y: 0, width: 2000, height: 1200, scale: 2, primary: true }],
			}),
			permissions: () => ({ accessibility: true, screenCapture: true }),
			presence: () => ({ idleMs: 5000, escapes: 0, front }),
			live_key: ({ hwnd }) => ({ done: true, hwnd }),
			live_scroll: ({ hwnd }) => ({ done: true, hwnd }),
			...handlers,
		})
		const computer = new SubprocessComputerUseHost({
			platform: 'darwin',
			verifyForegroundPointer: true,
			macHelper: { host, prepare: async () => ({ ok: true }) },
			foreground: { ladder },
			ocr: false,
			...options,
		})
		onTestFinished(() => computer.dispose())
		await computer.initialize()
		const sent = (cmd: string) => helper.asked.filter((call) => call.cmd === cmd)
		return { computer, helper, sent }
	}
	const signal = () => new AbortController().signal
	const key = (extra: Record<string, unknown> = {}) => ({
		kind: 'key' as const,
		key: 't',
		modifiers: ['command' as const],
		expiresAt: Date.now() + 2000,
		exclude: [7],
		refuseApp: () => false,
		...extra,
	})

	it('reads only the keyboard Escape count, and nothing for a reply it cannot read', async () => {
		let escapes: unknown = 3
		const { computer, sent } = await prepare({ live_escapes: () => ({ escapes }) })
		expect(await computer.liveEscapes(signal())).toBe(3)
		expect(sent('live_escapes')).toEqual([expect.objectContaining({ cmd: 'live_escapes' })])
		// Nothing else is asked of the helper for it: no window, no presence, no input.
		expect(sent('presence')).toHaveLength(0)
		escapes = -1
		expect(await computer.liveEscapes(signal())).toBeUndefined()
		escapes = 'many'
		expect(await computer.liveEscapes(signal())).toBeUndefined()
	})

	it('sends a key to the window that has the keyboard, without a turn', async () => {
		const { computer, sent } = await prepare()
		const input = key()
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		// One character is left to the helper, which finds it on the layout selected when it presses.
		expect(sent('live_key')).toEqual([
			expect.objectContaining({
				version: 3,
				hwnd: 501,
				pid: 42,
				character: 't',
				flags: ['command'],
				expiresAt: input.expiresAt,
				exclude: [7],
			}),
		])
		expect(sent('live_key')[0]).not.toHaveProperty('code')
	})

	it.each([
		['return', 36],
		['Page_Down', 121],
		['f13', 105],
		['f20', 90],
		['help', 114],
		['cmd+f5', 96],
	])('sends the named key %s by its fixed code, whatever the layout', async (name, code) => {
		const { computer, sent } = await prepare()
		expect(await computer.liveInput(key({ key: name, modifiers: [] }), signal())).toEqual({
			status: 'sent',
		})
		expect(sent('live_key')).toEqual([expect.objectContaining({ code, flags: [] })])
		expect(sent('live_key')[0]).not.toHaveProperty('character')
	})

	it.each([
		['?', '?'],
		['+', '+'],
		['Ö', 'Ö'],
		['o\u0308', 'ö'],
		['\u{1F9D1}\u{1F3FD}\u200D\u{1F4BB}', '\u{1F9D1}\u{1F3FD}\u200D\u{1F4BB}'],
		['cmd+t', 't'],
	])('sends the character of %s as one composed character', async (name, character) => {
		const { computer, sent } = await prepare()
		expect(await computer.liveInput(key({ key: name, modifiers: [] }), signal())).toEqual({
			status: 'sent',
		})
		expect(sent('live_key')).toEqual([expect.objectContaining({ character, flags: [] })])
	})

	it('presses a modifier on its own by its key code, and holds fn like any modifier', async () => {
		const { computer, sent } = await prepare()
		for (const input of [
			key({ key: 'shift', modifiers: ['command'] }),
			key({ key: 'fn', modifiers: [] }),
			key({ key: 'left', modifiers: ['fn'] }),
		])
			expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(sent('live_key')).toEqual([
			expect.objectContaining({ code: 56, flags: ['command'] }),
			expect.objectContaining({ code: 63, flags: [] }),
			expect.objectContaining({ code: 123, flags: ['fn'] }),
		])
	})

	it('answers a character the selected layout cannot type as an unavailable key', async () => {
		const { computer, sent } = await prepare({
			live_key: () => {
				throw Object.assign(new Error('no'), { code: 'key_unavailable' })
			},
		})
		expect(await computer.liveInput(key({ key: '\u00df' }), signal())).toEqual({
			status: 'refused',
			cause: 'key',
		})
		expect(sent('live_key')).toEqual([expect.objectContaining({ character: '\u00df' })])
	})

	it('tells a secure field that has the keyboard apart from the person typing', async () => {
		const refuse = () => {
			throw Object.assign(new Error('no'), { code: 'visual_secure' })
		}
		const { computer } = await prepare({ live_key: refuse, live_click: refuse })
		expect(await computer.liveInput(key(), signal())).toEqual({
			status: 'refused',
			cause: 'visual_secure',
		})
		const click = {
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [],
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		expect(await computer.liveInput(click, signal())).toEqual({
			status: 'refused',
			cause: 'visual_secure',
		})
	})

	// Each input is built when its test runs: a deadline taken while tests are collected could pass first.
	it.each([
		['an excluded app in front', () => key({ exclude: [42] }), 'owner'],
		[
			'an app that takes no keys',
			() => key({ refuseApp: (app: string) => app === 'Notes' }),
			'app_keys',
		],
		['no answer on which apps take keys', () => key({ refuseApp: undefined }), 'app_keys'],
		['an unknown key', () => key({ key: 'warp' }), 'key'],
		['two characters', () => key({ key: 'ab' }), 'key'],
		['a control character', () => key({ key: '\n' }), 'key'],
		['no key at all', () => key({ key: '' }), 'key'],
		[
			'a modifier pressed while it is held',
			() => key({ key: 'shift', modifiers: ['shift'] }),
			'key',
		],
		['an expired request', () => key({ expiresAt: Date.now() - 1 }), 'frame'],
		['a request too far ahead', () => key({ expiresAt: Date.now() + 9000 }), 'frame'],
	])('sends nothing for %s', async (_, input, cause) => {
		const { computer, sent } = await prepare()
		expect(await computer.liveInput(input(), signal())).toEqual({ status: 'refused', cause })
		expect(sent('live_key')).toHaveLength(0)
	})

	it('tells a refusal before sending from an input that may have gone out', async () => {
		const refuse = (code: string) => () => {
			throw Object.assign(new Error('no'), { code })
		}
		let { computer } = await prepare({ live_key: refuse('visual_input') })
		expect(await computer.liveInput(key(), signal())).toEqual({
			status: 'refused',
			cause: 'visual_input',
		})
		;({ computer } = await prepare({ live_key: () => ({ done: true, hwnd: 999 }) }))
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'uncertain' })
		;({ computer } = await prepare({ live_key: refuse('event_failed') }))
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'uncertain' })
	})

	// Input held up by the person was aimed before they used the computer. It is not waited for and sent
	// afterwards: one refusal, and whoever asked looks again.
	describe("while the person's own key, button or wheel is in use", () => {
		const inUse = () => {
			throw Object.assign(new Error('no'), { code: 'visual_input' })
		}
		/** Refused for the person the first time only: a second try would go out. */
		const busyOnce = (then: Handler): Handler => {
			let asked = 0
			return (call) => (asked++ ? then(call) : inUse())
		}
		const done = () => ({ acting: false, escaped: false })

		it.each([
			['a key', 'live_key', () => key()],
			['text', 'live_text', () => text()],
		])('refuses %s once and never sends it later', async (_, cmd, input) => {
			const { computer, sent } = await prepare({
				[cmd]: busyOnce(({ hwnd }) => ({ done: true, typed: 1, hwnd })),
				live_person: done,
			})
			expect(await computer.liveInput(input(), signal())).toEqual({
				status: 'refused',
				cause: 'visual_input',
			})
			expect(sent(cmd)).toHaveLength(1)
			expect(sent('live_person')).toHaveLength(0)
		})

		it('claims a click once and does not send it again', async () => {
			const claim = vi.fn(() => true)
			const { computer, sent } = await prepare({
				live_target: () => ({ window: menuBarItem }),
				live_click: busyOnce(({ hwnd }) => ({ done: true, hwnd })),
				live_person: done,
			})
			computer.beginTurn('turn')
			const press = {
				x: 1730,
				y: 19,
				label: 'Wi\u2011Fi',
				expiresAt: Date.now() + 2000,
				exclude: [],
				refuseApp: () => false,
				claim,
			}
			expect(await computer.pressLiveSurface(press, signal())).toEqual({
				status: 'refused',
				cause: 'visual_input',
			})
			expect(claim).toHaveBeenCalledOnce()
			expect(sent('live_click')).toHaveLength(1)
		})
	})

	it('sends a wheel input in pixels at a physical point, with the display scale', async () => {
		const { computer, sent } = await prepare()
		const expiresAt = Date.now() + 2000
		const seen: string[] = []
		const input = {
			kind: 'scroll' as const,
			x: 800,
			y: 600,
			dy: -120,
			dx: 0,
			modifiers: [],
			expiresAt,
			exclude: [99],
			refuseApp: (app: string) => {
				seen.push(app)
				return false
			},
		}
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		// WINDOWS[0] covers the point; the window behind it never takes the wheel.
		expect(seen).toEqual([WINDOWS[0]?.process])
		expect(sent('live_scroll')).toEqual([
			expect.objectContaining({
				version: 1,
				hwnd: 501,
				x: 800,
				y: 600,
				scale: 2,
				dy: -120,
				dx: 0,
				flags: [],
				exclude: [99],
			}),
		])
		expect(sent('presence')).toHaveLength(0)
	})

	it.each([
		['an app that takes no wheel input', { refuseApp: () => true }, { cause: 'app' }],
		[
			'an excluded app',
			{ exclude: [WINDOWS[0]?.pid ?? 0] },
			{ cause: 'owner', check: 'host_own_window' },
		],
		[
			'a point no window covers',
			{ x: 60_000, y: 60_000 },
			{ cause: 'owner', check: 'host_no_window' },
		],
	])('sends no wheel input to %s', async (_, extra, why) => {
		const { computer, sent } = await prepare()
		const input = {
			kind: 'scroll' as const,
			x: 800,
			y: 600,
			dy: 40,
			dx: 0,
			modifiers: [],
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
			...extra,
		}
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'refused', ...why })
		expect(sent('live_scroll')).toHaveLength(0)
	})
	const text = (extra: Record<string, unknown> = {}) => ({
		kind: 'text' as const,
		text: 'merhaba dünya ğüşıöç',
		modifiers: [] as const,
		expiresAt: Date.now() + 2000,
		exclude: [7],
		refuseApp: () => false,
		...extra,
	})

	it('types text as Unicode into the window that has the keyboard', async () => {
		const typed = { text: '' }
		const { computer, sent } = await prepare({
			live_text: ({ hwnd, text: value }) => {
				typed.text = String(value)
				return { done: true, typed: String(value).length, hwnd }
			},
		})
		const input = text()
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(typed.text).toBe(input.text)
		expect(sent('live_text')).toEqual([
			expect.objectContaining({
				version: 3,
				hwnd: 501,
				pid: 42,
				expiresAt: input.expiresAt,
				exclude: [7],
			}),
		])
	})

	it.each([
		['a Return, which would submit', { text: 'hi\n' }, 'text'],
		['a Tab, which would move focus', { text: 'a\tb' }, 'text'],
		['nothing to type', { text: '' }, 'text'],
		['an app that takes no text', { refuseApp: (app: string) => app === 'Notes' }, 'app_keys'],
		['an excluded app in front', { exclude: [42] }, 'owner'],
	])('types nothing for %s', async (_, extra, cause) => {
		const input = text(extra)
		const { computer, sent } = await prepare({
			live_text: ({ hwnd }) => ({ done: true, typed: 1, hwnd }),
		})
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'refused', cause })
		expect(sent('live_text')).toHaveLength(0)
	})

	it('reports text the helper stopped partway as uncertain, never as nothing sent', async () => {
		const { computer } = await prepare({
			live_text: ({ hwnd }) => ({ done: false, typed: 3, hwnd }),
		})
		expect(await computer.liveInput(text(), signal())).toEqual({ status: 'uncertain', typed: 3 })
	})

	it.each([
		['visual_input', { cause: 'visual_input' }],
		['visual_owner', { cause: 'visual_owner' }],
		['Not a code', {}],
		[7, {}],
	])('names the check that stopped a text partway (%j)', async (stopped, named) => {
		const { computer } = await prepare({
			live_text: ({ hwnd }) => ({ done: false, typed: 3, stopped, hwnd }),
		})
		expect(await computer.liveInput(text(), signal())).toEqual({
			status: 'uncertain',
			typed: 3,
			...named,
		})
	})

	it('types text only into the window it names, while that window has the keyboard', async () => {
		const window = { hwnd: 501, pid: 42, app: 'notes' }
		const typed = await prepare({
			live_text: ({ hwnd, text: value }) => ({ done: true, typed: String(value).length, hwnd }),
		})
		expect(await typed.computer.liveInput(text({ window }), signal())).toEqual({ status: 'sent' })
		// The helper is told the app too, and checks the window's own app before the first character.
		expect(typed.sent('live_text')).toEqual([
			expect.objectContaining({ hwnd: 501, pid: 42, app: 'notes' }),
		])
		// Another window, another process, another app, or a window that is not one: nothing is typed.
		for (const other of [
			{ ...window, hwnd: 502 },
			{ ...window, pid: 43 },
			{ ...window, app: 'Notes Plus' },
			{ ...window, hwnd: 0 },
			{ ...window, pid: 1.5 },
			{ ...window, app: ' notes' },
			{ hwnd: 501, pid: 42 },
		]) {
			const { computer, sent } = await prepare({
				live_text: ({ hwnd }) => ({ done: true, typed: 1, hwnd }),
			})
			expect(
				await computer.liveInput(text({ window: other }) as unknown as LiveInput, signal()),
			).toEqual({ status: 'refused', cause: 'visual_owner' })
			expect(sent('live_text')).toHaveLength(0)
		}
		// One name in two Unicode forms is one app.
		const composed = await prepare({
			presence: () => ({ idleMs: 5000, escapes: 0, front: { ...front, app: 'Café' } }),
			live_text: ({ hwnd }) => ({ done: true, typed: 1, hwnd }),
		})
		expect(
			await composed.computer.liveInput(
				text({ text: 'a', window: { ...window, app: 'CAFE\u0301' } }),
				signal(),
			),
		).toEqual({ status: 'sent' })
		// The helper's own refusal of the window's app is a refusal, too.
		const helperRefuses = await prepare({
			live_text: () => {
				throw Object.assign(new Error('no'), { code: 'visual_owner' })
			},
		})
		expect(await helperRefuses.computer.liveInput(text({ window }), signal())).toEqual({
			status: 'refused',
			cause: 'visual_owner',
		})
	})

	it('asks the helper nothing for a live input while the switch is off, and still releases', async () => {
		const { computer, helper } = await prepare(
			{ live_release: () => ({ done: true }) },
			{ allowed: () => false },
		)
		const before = helper.asked.length
		const press = {
			x: 800,
			y: 600,
			label: 'Wi\u2011Fi',
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		const off = { status: 'refused', cause: 'unavailable' }
		expect(await computer.liveInput(key(), signal())).toEqual(off)
		expect(await computer.liveInput(text(), signal())).toEqual(off)
		expect(await computer.pressLiveSurface(press, signal())).toEqual(off)
		expect(helper.asked.slice(before)).toEqual([])
		const release = {
			kind: 'release' as const,
			lease: 1,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [],
		}
		expect(await computer.liveInput(release, signal())).toEqual({ status: 'sent' })
		expect(helper.asked.slice(before)).toMatchObject([{ cmd: 'live_release' }])
	})

	it.each([
		['a key', 'presence', 'live_key'],
		['text', 'presence', 'live_text'],
		['a surface click', 'live_target', 'live_click'],
	])('sends %s nowhere when the switch goes off while it is checked', async (_, check, cmd) => {
		let on = true
		const off = (reply: Record<string, unknown>) => () => {
			on = false
			return reply
		}
		const { computer, sent } = await prepare(
			{
				presence: check === 'presence' ? off({ idleMs: 5000, escapes: 0, front }) : () => ({}),
				live_target: off({ window: menuBarItem }),
				live_text: ({ hwnd }) => ({ done: true, typed: 1, hwnd }),
				live_click: ({ hwnd }) => ({ done: true, hwnd }),
			},
			{ allowed: () => on },
		)
		const claim = vi.fn(() => true)
		const press = {
			x: 1730,
			y: 19,
			label: 'Wi\u2011Fi',
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
			claim,
		}
		const outcome =
			cmd === 'live_click'
				? computer.pressLiveSurface(press, signal())
				: computer.liveInput(cmd === 'live_key' ? key() : text(), signal())
		expect(await outcome).toEqual({ status: 'refused', cause: 'unavailable' })
		expect(sent(check)).toHaveLength(1)
		expect(sent(cmd)).toHaveLength(0)
		// A click that was never sent has used up nothing.
		expect(claim).not.toHaveBeenCalled()
	})

	it.each([
		['nothing else happens', 0, { hwnd: 501, pid: 7, take: true }],
		['the person acts in between', 1, { hwnd: 222, pid: 7 }],
	])(
		'types after a click whose window left the keyboard with a sibling, when %s',
		async (_, acts, into) => {
			const person = { actions: 5 }
			// Another app's window has the keyboard before the click, the clicked app's other window after it.
			let keyboard = { windowId: 600, pid: 50, app: 'Mail' }
			const { computer, sent } = await prepare({
				presence: () => ({
					idleMs: 5000,
					escapes: 0,
					actionRevision: person.actions,
					front: keyboard,
				}),
				live_click: ({ hwnd }) => {
					keyboard = { windowId: 222, pid: 7, app: 'TextEdit' }
					return { done: true, hwnd, pid: 7, focused: 222 }
				},
				live_text: ({ hwnd, text: value }) => ({ done: true, typed: String(value).length, hwnd }),
			})
			const click = {
				kind: 'click' as const,
				x: 800,
				y: 600,
				modifiers: [] as const,
				expiresAt: Date.now() + 2000,
				exclude: [],
				refuseApp: () => false,
			}
			expect(await computer.liveInput(click, signal())).toMatchObject({ status: 'sent' })
			person.actions += acts
			expect(await computer.liveInput(text({ exclude: [] }), signal())).toEqual({ status: 'sent' })
			expect(sent('live_text')).toEqual([expect.objectContaining(into)])
			if (acts) expect(sent('live_text')[0]).not.toHaveProperty('take')
		},
	)

	it('names the window and process a click went to, when the helper names both', async () => {
		const click = {
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		const named = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd, pid: 7 }) })
		expect(await named.computer.liveInput(click, signal())).toEqual({
			status: 'sent',
			hwnd: 501,
			pid: 7,
		})
		for (const pid of [0, -1, 1.5, '7', 0x80000000]) {
			const { computer } = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd, pid }) })
			expect(await computer.liveInput(click, signal())).toEqual({ status: 'sent' })
		}
	})

	it('refuses, never as uncertain, whatever fails before the input itself is sent', async () => {
		const fail = () => {
			throw Object.assign(new Error('no'), { code: 'op_timeout' })
		}
		const click = (extra: Record<string, unknown> = {}) => ({
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
			...extra,
		})
		const scroll = { ...click(), kind: 'scroll' as const, dy: 40, dx: 0 }
		// The window in front could not be read.
		for (const input of [key(), text()]) {
			const { computer, helper } = await prepare({ presence: fail })
			expect(await computer.liveInput(input, signal())).toEqual({
				status: 'refused',
				cause: 'read',
			})
			expect(inputCommands(helper.asked)).toHaveLength(0)
		}
		// The window at the point, or the window list, could not be read.
		for (const input of [click(), scroll, drag()]) {
			const { computer, helper } = await prepare({ windows: fail, live_target: fail })
			expect(await computer.liveInput(input, signal())).toEqual({
				status: 'refused',
				cause: 'read',
			})
			expect(inputCommands(helper.asked)).toHaveLength(0)
		}
		// The signal ended after the checks, before the request was written.
		for (const make of [
			click,
			(extra: Record<string, unknown>) => key(extra),
			(extra: Record<string, unknown>) => text(extra),
		]) {
			const controller = new AbortController()
			const { computer, helper } = await prepare({
				live_click: done,
				live_text: ({ hwnd }) => ({ done: true, typed: 1, hwnd }),
			})
			const input = make({
				refuseApp: () => {
					controller.abort()
					return false
				},
			})
			expect(await computer.liveInput(input, controller.signal)).toEqual({
				status: 'refused',
				cause: 'aborted',
			})
			expect(inputCommands(helper.asked)).toHaveLength(0)
		}
	})

	it('answers as uncertain only an input whose request went out', async () => {
		const click = {
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		// The signal ends while the helper holds the click.
		const controller = new AbortController()
		const held = await prepare({ live_click: done })
		held.helper.hold('live_click')
		const arrived = held.helper.arrival('live_click')
		const pending = held.computer.liveInput(click, controller.signal)
		await arrived
		controller.abort()
		expect(await pending).toEqual({ status: 'uncertain' })
		// The connection ends while the helper types.
		const link: { end?: () => void } = {}
		const lost = await prepare({
			live_text: () => {
				link.end?.()
				return { done: true, typed: 1, hwnd: 501 }
			},
		})
		link.end = () => lost.helper.disconnect?.()
		expect(await lost.computer.liveInput(text(), signal())).toEqual({ status: 'uncertain' })
		expect(lost.sent('live_text')).toHaveLength(1)
	})

	it('clicks the window seen at a physical point, without a control name', async () => {
		const { computer, sent } = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd }) })
		const input = {
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [99],
			refuseApp: () => false,
		}
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(sent('live_click')).toEqual([
			expect.objectContaining({
				version: 1,
				hwnd: 501,
				x: 800,
				y: 600,
				scale: 2,
				flags: [],
				exclude: [99],
			}),
		])
		expect(sent('live_click')[0]).not.toHaveProperty('button')
		const refused = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd }) })
		expect(await refused.computer.liveInput({ ...input, refuseApp: () => true }, signal())).toEqual(
			{ status: 'refused', cause: 'app' },
		)
		expect(refused.sent('live_click')).toHaveLength(0)
	})

	/** A menu bar item: Control Center owns its window, another app answers there, no ordinary window does. */
	const menuBarItem = {
		hwnd: 77,
		pid: 673,
		appPid: 7624,
		apps: ['Control Center', 'Vault'],
		surface: true,
	}

	it('clicks a menu bar item, which is in no list of ordinary windows', async () => {
		const seen: string[] = []
		const { computer, sent } = await prepare({
			live_target: () => ({ window: menuBarItem }),
			live_click: ({ hwnd }) => ({ done: true, hwnd }),
		})
		const input = {
			kind: 'click' as const,
			x: 1730,
			y: 19,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [99],
			refuseApp: (app: string) => {
				seen.push(app)
				return false
			},
		}
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(sent('live_target')).toEqual([
			expect.objectContaining({ version: 1, x: 1730, y: 19, scale: 2, exclude: [99] }),
		])
		expect(sent('live_click')).toEqual([expect.objectContaining({ hwnd: 77, x: 1730, y: 19 })])
		expect(sent('live_click')[0]).not.toHaveProperty('label')
		expect(sent('windows')).toHaveLength(0)
		// A rule about either app applies: the one that holds the item and the one it belongs to.
		expect(seen).toEqual(['Control Center', 'Vault'])
	})

	it.each([
		[
			'a denied app behind a menu bar item',
			{ refuseApp: (app: string) => app === 'Vault' },
			{ cause: 'app' },
		],
		[
			'an excluded app behind a menu bar item',
			{ exclude: [7624] },
			{ cause: 'owner', check: 'host_own_window' },
		],
		['an excluded owner', { exclude: [673] }, { cause: 'owner', check: 'host_own_window' }],
		['no answer on which apps may be clicked', { refuseApp: undefined }, { cause: 'app' }],
	])('clicks nothing for %s', async (_, extra, why) => {
		const { computer, sent } = await prepare({
			live_target: () => ({ window: menuBarItem }),
			live_click: ({ hwnd }) => ({ done: true, hwnd }),
		})
		const point = { x: 1730, y: 19, expiresAt: Date.now() + 2000, exclude: [] }
		const input = { kind: 'click' as const, modifiers: [], ...point, refuseApp: () => false }
		expect(await computer.liveInput({ ...input, ...extra } as LiveInput, signal())).toEqual({
			status: 'refused',
			...why,
		})
		expect(sent('live_click')).toHaveLength(0)
	})

	it('clicks nothing where no window takes a press, or where the answer cannot be read', async () => {
		const input = {
			kind: 'click' as const,
			x: 800,
			y: 600,
			modifiers: [] as const,
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		const unread = { cause: 'read' }
		for (const [reply, why] of [
			[{ window: null }, { cause: 'owner', check: 'host_no_window' }],
			[{}, unread],
			[{ window: { ...menuBarItem, apps: [] } }, unread],
			[{ window: { ...menuBarItem, apps: [1] } }, unread],
			[{ window: { ...menuBarItem, hwnd: 0 } }, unread],
			[{ window: { ...menuBarItem, appPid: 'x' } }, unread],
			[{ window: { ...menuBarItem, surface: 1 } }, unread],
		] as const) {
			const { computer, sent } = await prepare({ live_target: () => reply })
			expect(await computer.liveInput(input, signal())).toEqual({ status: 'refused', ...why })
			expect(sent('live_click')).toHaveLength(0)
		}
	})

	it("presses a surface inside the session's own turn, and leaves an ordinary window to the turn", async () => {
		const press = {
			x: 1730,
			y: 19,
			label: 'Wi\u2011Fi',
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		const { computer, sent } = await prepare({
			live_target: () => ({ window: menuBarItem }),
			live_click: ({ hwnd }) => ({ done: true, hwnd }),
		})
		computer.beginTurn('turn')
		// Every other live input still waits for the turn.
		expect(await computer.liveInput({ kind: 'click', modifiers: [], ...press }, signal())).toEqual({
			status: 'refused',
			cause: 'busy',
		})
		// The claim is asked right before the click goes out, and false keeps it.
		expect(await computer.pressLiveSurface({ ...press, claim: () => false }, signal())).toEqual({
			status: 'refused',
			cause: 'aborted',
		})
		expect(sent('live_click')).toHaveLength(0)
		expect(await computer.pressLiveSurface({ ...press, claim: () => true }, signal())).toEqual({
			status: 'sent',
		})
		expect(sent('live_click')).toEqual([
			expect.objectContaining({ hwnd: 77, label: 'Wi\u2011Fi', flags: [] }),
		])

		const window = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd }) })
		expect(await window.computer.pressLiveSurface({ ...press, x: 800, y: 600 }, signal())).toEqual({
			status: 'window',
		})
		expect(window.sent('live_click')).toHaveLength(0)
	})

	it('clicks with the right or middle button and the modifiers held', async () => {
		const { computer, sent } = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd }) })
		const click = (button: LiveButton | undefined, modifiers: readonly LiveModifier[]) => ({
			kind: 'click' as const,
			x: 800,
			y: 600,
			...(button ? { button } : {}),
			modifiers,
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		})
		for (const input of [
			click('right', []),
			click('middle', ['option']),
			click(undefined, ['shift', 'command']),
		])
			expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(sent('live_click')).toEqual([
			expect.objectContaining({ hwnd: 501, button: 'right', flags: [] }),
			expect.objectContaining({ hwnd: 501, button: 'middle', flags: ['option'] }),
			expect.objectContaining({ hwnd: 501, flags: ['shift', 'command'] }),
		])
		expect(sent('live_click')[2]).not.toHaveProperty('button')
	})

	it('sends nothing for a button the helper does not know', async () => {
		const { computer, sent } = await prepare({ live_click: ({ hwnd }) => ({ done: true, hwnd }) })
		const input = {
			kind: 'click',
			x: 800,
			y: 600,
			button: 'back',
			modifiers: [],
			expiresAt: Date.now() + 2000,
			exclude: [],
			refuseApp: () => false,
		}
		expect(await computer.liveInput(input as unknown as LiveInput, signal())).toEqual({
			status: 'refused',
			cause: 'button',
		})
		expect(sent('live_click')).toHaveLength(0)
	})

	// WINDOWS[0] (501, TextEdit) spans 100..1300 by 100..900 in front; WINDOWS[1] (502, Finder) is behind it.
	const drag = (extra: Record<string, unknown> = {}) => ({
		kind: 'drag' as const,
		path: [
			{ x: 800, y: 600 },
			{ x: 1000, y: 650 },
			{ x: 1250, y: 850 },
		],
		durations: [0, 250],
		modifiers: ['shift' as const],
		expiresAt: Date.now() + 2000,
		exclude: [99],
		refuseApp: () => false,
		...extra,
	})
	const done: Handler = ({ hwnd }) => ({ done: true, hwnd })
	/** Every helper command that could post input, whatever its name. */
	const inputCommands = (asked: readonly Record<string, unknown>[]) =>
		asked.filter(({ cmd }) =>
			/^(live_(?!target$)|press_|click|key$|type$|scroll$)/.test(String(cmd)),
		)

	it('drags in the window seen at the first point, as one helper request', async () => {
		const { computer, helper, sent } = await prepare({ live_drag: done })
		const seen: string[] = []
		const input = drag({
			refuseApp: (app: string) => {
				seen.push(app)
				return false
			},
		})
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(seen).toEqual([WINDOWS[0]?.process])
		expect(sent('live_drag')).toEqual([
			{
				id: expect.any(Number),
				cmd: 'live_drag',
				version: 1,
				hwnd: 501,
				path: input.path,
				durations: [0, 250],
				scale: 2,
				flags: ['shift'],
				expiresAt: input.expiresAt,
				exclude: [99],
				token: expect.any(Number),
			},
		])
		// The whole drag is that one request: nothing else that could post input was asked.
		expect(inputCommands(helper.asked)).toEqual(sent('live_drag'))
		expect(sent('presence')).toHaveLength(0)
	})

	it('drags with the right or middle button, and sends only the coordinates of each point', async () => {
		const { computer, sent } = await prepare({ live_drag: done })
		for (const button of ['right', 'middle'] as const)
			expect(
				await computer.liveInput(
					drag({
						button,
						path: [
							{ x: 800, y: 600, label: 'start' },
							{ x: 800, y: 600 },
						],
						durations: [0],
						modifiers: [],
					}),
					signal(),
				),
			).toEqual({ status: 'sent' })
		expect(sent('live_drag')).toEqual([
			expect.objectContaining({
				button: 'right',
				path: [
					{ x: 800, y: 600 },
					{ x: 800, y: 600 },
				],
			}),
			expect.objectContaining({ button: 'middle', durations: [0], flags: [] }),
		])
	})

	it.each([
		['a point over a window behind it', [{ x: 50, y: 50 }]],
		['a point no window covers', [{ x: 60_000, y: 60_000 }]],
		['a point just past its edge', [{ x: 1300, y: 600 }]],
	])('refuses %s as off the path, sending no input', async (_, more) => {
		const { computer, helper, sent } = await prepare({ live_drag: done })
		const input = drag({ path: [{ x: 800, y: 600 }, ...more], durations: [0] })
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'refused', cause: 'path' })
		expect(sent('live_drag')).toHaveLength(0)
		expect(inputCommands(helper.asked)).toHaveLength(0)
	})

	it('refuses a drag that passes a window in front of its own, but not a minimized one', async () => {
		const front = (minimized: boolean) => () => ({
			windows: [
				{
					...WINDOWS[0],
					hwnd: 503,
					pid: 9,
					process: 'Notes',
					x: 950,
					y: 600,
					width: 200,
					height: 200,
					z: 0,
					minimized,
				},
				{ ...WINDOWS[0], z: 1 },
				{ ...WINDOWS[1], z: 2 },
			],
		})
		const covered = await prepare({ live_drag: done, windows: front(false) })
		expect(await covered.computer.liveInput(drag(), signal())).toEqual({
			status: 'refused',
			cause: 'path',
		})
		expect(covered.sent('live_drag')).toHaveLength(0)
		const hidden = await prepare({ live_drag: done, windows: front(true) })
		expect(await hidden.computer.liveInput(drag(), signal())).toEqual({ status: 'sent' })
		expect(hidden.sent('live_drag')).toEqual([expect.objectContaining({ hwnd: 501 })])
	})

	it.each([
		['an excluded app', () => drag({ exclude: [WINDOWS[0]?.pid ?? 0] }), 'owner'],
		[
			'an app that takes no live input',
			() => drag({ refuseApp: (app: string) => app === 'TextEdit' }),
			'app',
		],
		['no answer on which apps take it', () => drag({ refuseApp: undefined }), 'app'],
		[
			'a first point no window covers',
			() =>
				drag({
					path: [
						{ x: 60_000, y: 60_000 },
						{ x: 800, y: 600 },
					],
					durations: [0],
				}),
			'owner',
		],
	])('sends no drag to %s', async (_, input, cause) => {
		const { computer, helper } = await prepare({ live_drag: done })
		expect(await computer.liveInput(input(), signal())).toEqual({ status: 'refused', cause })
		expect(inputCommands(helper.asked)).toHaveLength(0)
	})

	const points = (count: number) =>
		Array.from({ length: count }, (_, i) => ({ x: 800 + i, y: 600 }))
	it.each([
		['one point', { path: points(1), durations: [] }],
		['33 points', { path: points(33), durations: Array(32).fill(0) }],
		['a missing leg time', { durations: [0] }],
		['an extra leg time', { durations: [0, 0, 0] }],
		['a negative leg time', { durations: [-1, 0] }],
		['a leg over 5 seconds', { durations: [5001, 0] }],
		['legs over 10 seconds in all', { path: points(4), durations: [5000, 5000, 1] }],
		['a fraction of a millisecond', { durations: [0.5, 0] }],
		['a time that is no number', { durations: ['0', 0] }],
		[
			'a coordinate that is not finite',
			{
				path: [
					{ x: 800, y: 600 },
					{ x: Number.NaN, y: 600 },
				],
				durations: [0],
			},
		],
		[
			'a coordinate too far out',
			{
				path: [
					{ x: 800, y: 600 },
					{ x: 131_073, y: 600 },
				],
				durations: [0],
			},
		],
		['a point without y', { path: [{ x: 800, y: 600 }, { x: 900 }], durations: [0] }],
		['no path at all', { path: undefined }],
	])('sends nothing for a drag with %s', async (_, extra) => {
		const { computer, helper } = await prepare({ live_drag: done })
		const input = drag(extra) as unknown as LiveInput
		expect(await computer.liveInput(input, signal())).toEqual({ status: 'refused', cause: 'drag' })
		expect(inputCommands(helper.asked)).toHaveLength(0)
	})

	it('takes 32 points and 10 seconds of legs, at most 5 each', async () => {
		const { computer, sent } = await prepare({ live_drag: done })
		for (const input of [
			drag({ path: points(32), durations: Array(31).fill(0) }),
			drag({ path: points(3), durations: [5000, 5000] }),
		])
			expect(await computer.liveInput(input, signal())).toEqual({ status: 'sent' })
		expect(sent('live_drag')).toHaveLength(2)
	})

	it('sends nothing for an unknown button or an expired drag', async () => {
		const { computer, helper } = await prepare({ live_drag: done })
		expect(
			await computer.liveInput(drag({ button: 'back' }) as unknown as LiveInput, signal()),
		).toEqual({ status: 'refused', cause: 'button' })
		expect(await computer.liveInput(drag({ expiresAt: Date.now() - 1 }), signal())).toEqual({
			status: 'refused',
			cause: 'frame',
		})
		expect(inputCommands(helper.asked)).toHaveLength(0)
	})

	it.each([
		['the person moved the pointer or pressed Escape', 'drag_input'],
		['it was stopped while it ran', 'drag_stopped'],
		['the window changed under it', 'drag_cut'],
		['it began a drag-and-drop session', 'drag_system'],
	])('answers a drag as uncertain, saying why, when %s', async (_, code) => {
		const { computer, sent } = await prepare({
			live_drag: () => {
				throw Object.assign(new Error('no'), { code })
			},
		})
		expect(await computer.liveInput(drag(), signal())).toEqual({ status: 'uncertain', cause: code })
		// Never sent again.
		expect(sent('live_drag')).toHaveLength(1)
	})

	it.each([
		['the helper failed in a way it does not name', 'event_failed'],
		['the helper ran out of time', 'op_timeout'],
	])('answers a drag as uncertain, with no cause, when %s', async (_, code) => {
		const { computer, sent } = await prepare({
			live_drag: () => {
				throw Object.assign(new Error('no'), { code })
			},
		})
		expect(await computer.liveInput(drag(), signal())).toEqual({ status: 'uncertain' })
		expect(sent('live_drag')).toHaveLength(1)
	})

	it('answers a drag the helper does not confirm as uncertain', async () => {
		const { computer } = await prepare({ live_drag: () => ({ done: true, hwnd: 999 }) })
		expect(await computer.liveInput(drag(), signal())).toEqual({ status: 'uncertain' })
	})

	it.each([
		['visual_path', 'path'],
		['visual_input', 'visual_input'],
		['visual_secure', 'visual_secure'],
		['visual_owner', 'visual_owner'],
		['visual_label', 'visual_label'],
		['visual_frame', 'visual_frame'],
		['unknown_command', 'unknown_command'],
	])(
		'answers the helper refusing a drag before its press with %s as refused',
		async (code, cause) => {
			const { computer } = await prepare({
				live_drag: () => {
					throw Object.assign(new Error('no'), { code })
				},
			})
			expect(await computer.liveInput(drag(), signal())).toEqual({ status: 'refused', cause })
		},
	)

	it('refuses every other live input while a drag is out, and none after it', async () => {
		const { computer, sent } = await prepare({ live_drag: done })
		const pending = computer.liveInput(drag(), signal())
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'refused', cause: 'busy' })
		expect(await computer.liveInput(drag(), signal())).toEqual({ status: 'refused', cause: 'busy' })
		expect(await pending).toEqual({ status: 'sent' })
		expect(sent('live_drag')).toHaveLength(1)
		expect(sent('live_key')).toHaveLength(0)
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'sent' })
		// A drag refused before the helper is no longer out either.
		expect(await computer.liveInput(drag({ durations: [] }), signal())).toEqual({
			status: 'refused',
			cause: 'drag',
		})
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'sent' })
	})

	it('stops a drag that is out when its signal ends, and waits for the helper to answer', async () => {
		const controller = new AbortController()
		const { computer, helper, sent } = await prepare({
			live_drag: () => {
				throw Object.assign(new Error('no'), { code: 'drag_stopped' })
			},
			live_drag_stop: () => ({ done: true }),
		})
		helper.hold('live_drag')
		const arrived = helper.arrival('live_drag')
		const pending = computer.liveInput(drag(), controller.signal)
		const out = await arrived
		expect(sent('live_drag')).toEqual([out])
		expect(sent('live_drag_stop')).toHaveLength(0)
		// The voice reply it belongs to was interrupted while the helper held the button.
		const stopped = helper.arrival('live_drag_stop')
		controller.abort()
		await stopped
		expect(sent('live_drag_stop')).toEqual([
			{ id: expect.any(Number), cmd: 'live_drag_stop', version: 1, token: out.token },
		])
		// Until the helper answers, the button may still be down: nothing else goes in between.
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'refused', cause: 'busy' })
		helper.answer('live_drag')
		expect(await pending).toEqual({ status: 'uncertain', cause: 'drag_stopped' })
		expect(sent('live_key')).toHaveLength(0)
		expect(await computer.liveInput(key(), signal())).toEqual({ status: 'sent' })
		// Each drag has a token of its own, and a drag whose signal did not end sends no stop.
		const again = helper.arrival('live_drag')
		const second = computer.liveInput(drag(), signal())
		await again
		helper.answer('live_drag')
		expect(await second).toEqual({ status: 'uncertain', cause: 'drag_stopped' })
		expect(sent('live_drag')).toHaveLength(2)
		expect(sent('live_drag')[1]?.token).not.toBe(out.token)
		expect(sent('live_drag_stop')).toHaveLength(1)
	})

	it('answers a drag the helper finished as sent, even if its signal ended meanwhile', async () => {
		const controller = new AbortController()
		let busyMeanwhile: unknown
		const { computer, sent } = await prepare({
			live_drag: ({ hwnd }) => {
				// The signal ends while the helper still holds the button; the drag came up at its end anyway.
				controller.abort()
				void computer.liveInput(key(), signal()).then((outcome) => {
					busyMeanwhile = outcome
				})
				return { done: true, hwnd }
			},
			live_drag_stop: () => ({ done: true }),
		})
		expect(await computer.liveInput(drag(), controller.signal)).toEqual({ status: 'sent' })
		expect(busyMeanwhile).toEqual({ status: 'refused', cause: 'busy' })
		expect(sent('live_drag')).toHaveLength(1)
		expect(sent('live_drag_stop')).toHaveLength(1)
		expect(sent('live_key')).toHaveLength(0)
	})

	it('answers a drag the helper stopped before its button went down as refused', async () => {
		const { computer } = await prepare({
			live_drag: () => {
				throw Object.assign(new Error('no'), { code: 'aborted' })
			},
		})
		expect(await computer.liveInput(drag(), signal())).toEqual({
			status: 'refused',
			cause: 'aborted',
		})
	})

	it('sends no drag whose signal ended before it went out', async () => {
		const controller = new AbortController()
		controller.abort()
		const { computer, helper } = await prepare({ live_drag: done })
		expect(await computer.liveInput(drag(), controller.signal)).toEqual({
			status: 'refused',
			cause: 'aborted',
		})
		expect(inputCommands(helper.asked)).toHaveLength(0)
		// Nothing went out, so there is nothing to stop.
		expect(helper.asked.filter(({ cmd }) => cmd === 'live_drag_stop')).toHaveLength(0)
	})
})

// A task in the control bar is not ended by the person's own keys and clicks: its input is held.
describe('a task while the person uses the computer', () => {
	async function prepare() {
		const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
		onTestFinished(() => clock.mockRestore())
		const person = { actions: 5, acting: 0, escape: false, switchesOff: false }
		const monitor = new FakeMonitor()
		let escapes = 0
		monitor.state_ = () => ({ ...baseState, escapes })
		const { ladder } = makeLadder({ monitor })
		const allowed = { value: true }
		const { helper, host } = setup({
			displays: () => ({
				displays: [{ x: 0, y: 0, width: 2000, height: 1200, scale: 2, primary: true }],
			}),
			permissions: () => ({ accessibility: true, screenCapture: true }),
			presence: () => ({ idleMs: 5000, escapes: 0, actionRevision: person.actions, front: null }),
			live_person: () => {
				if (person.escape) escapes = 1
				if (person.switchesOff) allowed.value = false
				return { acting: person.acting-- > 0, escaped: person.escape }
			},
			key: () => ({}),
		})
		const computer = new SubprocessComputerUseHost({
			platform: 'darwin',
			macHelper: { host, prepare: async () => ({ ok: true }) },
			foreground: { ladder },
			onIntervention: () => {},
			allowed: () => allowed.value,
			ocr: false,
		})
		onTestFinished(() => computer.dispose())
		await computer.initialize()
		computer.beginTurn('task')
		const press = () => computer.execute({ type: 'key', keys: 'a' })
		/** Everything asked of the helper that could put input out. */
		const sent = () =>
			helper.asked.filter(({ cmd }) => /^(key|type|click|scroll|act|focus)$/.test(String(cmd)))
		return { computer, helper, person, press, sent, allowed }
	}
	const held = {
		type: 'ok',
		delivery: 'not_delivered',
		retrySafety: 'safe',
		detail: PERSON_USED_TEXT,
	}

	it('sends an input while the person leaves the computer alone', async () => {
		const { press, sent } = await prepare()
		await press()
		expect(sent()).toMatchObject([{ cmd: 'key' }])
	})

	it('waits until the person is done and answers the input as not delivered', async () => {
		const { helper, person, press, sent } = await prepare()
		person.acting = 2
		expect(await press()).toEqual(held)
		// Asked until they were done, and nothing of the input went out then or later.
		expect(helper.asked.filter(({ cmd }) => cmd === 'live_person')).toHaveLength(3)
		expect(sent()).toHaveLength(0)
	})

	it('holds an input planned on a look from before the person acted, until a fresh look', async () => {
		const { computer, person, press, sent } = await prepare()
		await computer.bindWindow('501')
		person.actions++
		expect(await press()).toEqual(held)
		expect(sent()).toHaveLength(0)
		await computer.bindWindow('501')
		await press()
		expect(sent()).toMatchObject([{ cmd: 'key' }])
	})

	it.each([
		['Escape', { acting: false, escaped: true }],
		['no word on whether they act', { escaped: false }],
		['no word on Escape', { acting: false }],
		['an empty answer', {}],
	])('does not call the person done on %s', async (_, reply) => {
		const { helper, host } = setup({ live_person: () => reply })
		await expect(host.personDone(Date.now() + 15_000)).resolves.toBe(false)
		expect(helper.asked.filter(({ cmd }) => cmd === 'live_person')).toHaveLength(1)
	})

	it('ends the turn on Escape while it waits, with nothing sent', async () => {
		const { person, press, sent } = await prepare()
		person.acting = 2
		person.escape = true
		await expect(press()).rejects.toThrow('pressed Escape')
		await expect(press()).rejects.toThrow('pressed Escape')
		expect(sent()).toHaveLength(0)
	})

	it('reads the switch at every action, and sends nothing once it is off', async () => {
		const { press, sent, allowed, helper } = await prepare()
		await press()
		allowed.value = false
		const before = helper.asked.length
		await expect(press()).rejects.toThrow(ComputerUseOffError)
		expect(helper.asked.slice(before)).toEqual([])
		expect(sent()).toHaveLength(1)
	})

	it('reads the switch again after asking about the person, right before the input', async () => {
		const { person, press, sent } = await prepare()
		person.switchesOff = true
		await expect(press()).rejects.toThrow(ComputerUseOffError)
		expect(sent()).toHaveLength(0)
	})
})

describe('verified application icon presses and window previews', () => {
	const path = '/Applications/OpenCode.app'
	const icon = { x: -212.5, y: 980, revision: 'dock-revision' }
	const points = { x: icon.x, y: icon.y }
	const iconCalls = (helper: ScriptedHelper) =>
		helper.asked.filter((call) => call.cmd === 'locate_app_icon' || call.cmd === 'press_app_icon')

	async function prepare(
		handlers: Record<string, Handler> = {},
		options: Pick<
			SubprocessComputerUseHostOptions,
			'allowed' | 'previewApplicationIcon' | 'previewWindowTarget' | 'screenSignal'
		> = {},
	) {
		const monitor = new FakeMonitor()
		const { ladder } = makeLadder({ monitor })
		const { helper, host, onPointer } = setup({
			displays: () => ({
				displays: [{ x: 0, y: 0, width: 2000, height: 1200, scale: 2, primary: true }],
			}),
			permissions: () => ({ accessibility: true, screenCapture: true }),
			locate_app_icon: () => icon,
			press_app_icon: () => ({ done: true, ...points }),
			...handlers,
		})
		const computer = new SubprocessComputerUseHost({
			platform: 'darwin',
			verifyForegroundPointer: true,
			macHelper: { host, prepare: async () => ({ ok: true }) },
			foreground: { ladder },
			onPointer,
			ocr: false,
			...options,
		})
		onTestFinished(() => computer.dispose())
		await computer.initialize()
		computer.beginTurn('launch')
		return { computer, host, helper, monitor, onPointer }
	}

	function previewFixture() {
		let started!: () => void
		const previewing = new Promise<void>((resolve) => {
			started = resolve
		})
		let confirm!: (ready: boolean) => void
		let fail!: (error: Error) => void
		const confirmed = new Promise<boolean>((resolve, reject) => {
			confirm = resolve
			fail = reject
		})
		const previewApplicationIcon = vi.fn(() => {
			started()
			return confirmed
		})
		return { previewApplicationIcon, previewing, confirm, fail }
	}

	it.each(['visible', 'focused', 'moved', 'unpainted', 'turn ended'] as const)(
		'waits for a browser control preview before any press (%s)',
		async (mode) => {
			const { previewApplicationIcon: previewWindowTarget, previewing, confirm } = previewFixture()
			const app = 'Example Browser'
			const point = { x: 175, y: 110 }
			let x = 300
			const press = () => ({ done: true, controlPoint: { hwnd: 501, ...point } })
			const { computer, helper, onPointer } = await prepare(
				{
					windows: () => ({ windows: [{ ...WINDOWS[0], process: app }] }),
					snapshot: ({ root }) =>
						simpleTree({
							app,
							nodes: [
								...(root ? [] : [node(0, -1, 'AXWindow', 'Untitled')]),
								node(1, 0, 'AXButton', 'Save', { rect: [x, 200, 100, 40], actions: ['invoke'] }),
							],
						}),
					act: press,
					invoke_visible: press,
				},
				{ previewWindowTarget },
			)
			const snap = await computer.uiSnapshot('501')
			const ref = snap.root.children?.[0]?.ref ?? ''
			const presses = () =>
				helper.asked.filter(({ cmd }) => cmd === 'act' || cmd === 'invoke_visible')
			const signal = new AbortController().signal
			const operation =
				mode === 'visible'
					? computer.invokeVisible(ref, signal)
					: computer.uiAct(ref, 'invoke', undefined, signal)
			await previewing
			expect(previewWindowTarget).toHaveBeenCalledExactlyOnceWith(point, signal)
			expect(presses()).toHaveLength(0)
			expect(onPointer).not.toHaveBeenCalled()
			if (mode === 'moved') x += 50
			if (mode === 'turn ended') await computer.endTurn()
			confirm(mode !== 'unpainted')
			const sent = mode === 'visible' || mode === 'focused'
			expect((await operation).ok).toBe(sent)
			expect(presses()).toHaveLength(sent ? 1 : 0)
			if (sent) expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'control', ...point })
			else expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it('previews and presses the same icon once, using its exact native revision', async () => {
		const { computer, helper, onPointer } = await prepare()
		expect(
			await computer.pressApplicationIcon(path, new AbortController().signal, () => true),
		).toBe(true)
		expect(iconCalls(helper)).toEqual([
			expect.objectContaining({ cmd: 'locate_app_icon', path }),
			expect.objectContaining({ cmd: 'press_app_icon', path, ...icon }),
		])
		expect(onPointer.mock.calls).toEqual([
			[{ kind: 'move', ...points }],
			[{ kind: 'control', ...points }],
		])
	})

	it('waits for the cursor preview before sending the press and reports the confirmed point', async () => {
		const { previewApplicationIcon, previewing, confirm } = previewFixture()
		const { computer, helper, onPointer } = await prepare({}, { previewApplicationIcon })
		const signal = new AbortController().signal
		const pressing = computer.pressApplicationIcon(path, signal, () => true)
		await previewing
		expect(previewApplicationIcon).toHaveBeenCalledExactlyOnceWith(points, signal)
		expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
		expect(onPointer).not.toHaveBeenCalled()
		confirm(true)
		await expect(pressing).resolves.toBe(true)
		expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon', 'press_app_icon'])
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'control', ...points })
	})

	it("withholds the press when the host's switch goes off while a preview is pending", async () => {
		const { previewApplicationIcon, previewing, confirm } = previewFixture()
		let on = true
		const { computer, helper } = await prepare({}, { previewApplicationIcon, allowed: () => on })
		const pressing = computer.pressApplicationIcon(path, new AbortController().signal, () => true)
		await previewing
		on = false
		confirm(true)
		await expect(pressing).resolves.toBe(false)
		expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
	})

	it.each(['revoked', 'false', 'rejected', 'cancelled'] as const)(
		'withholds the press when a pending preview is %s',
		async (outcome) => {
			const { previewApplicationIcon, previewing, confirm, fail } = previewFixture()
			const { computer, helper, onPointer } = await prepare({}, { previewApplicationIcon })
			const controller = new AbortController()
			let allowed = true
			const pressing = computer.pressApplicationIcon(path, controller.signal, () => allowed)
			await previewing
			if (outcome === 'cancelled') {
				controller.abort()
				await expect(pressing).resolves.toBe(false)
				confirm(true)
			} else if (outcome === 'rejected') fail(new Error('Preview closed'))
			else {
				allowed = outcome !== 'revoked'
				confirm(outcome !== 'false')
			}
			await expect(pressing).resolves.toBe(false)
			expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
			expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it('does not wait for or publish a cursor overlay when the screen signal is disabled', async () => {
		const previewApplicationIcon = vi.fn(async () => false)
		const { computer, helper, onPointer } = await prepare(
			{},
			{ previewApplicationIcon, screenSignal: false },
		)
		await expect(
			computer.pressApplicationIcon(path, new AbortController().signal, () => true),
		).resolves.toBe(true)
		expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon', 'press_app_icon'])
		expect(previewApplicationIcon).not.toHaveBeenCalled()
		expect(onPointer).not.toHaveBeenCalled()
	})

	it('does not send a relative, noncanonical or non-bundle path to the helper', async () => {
		const { computer, helper, onPointer } = await prepare()
		for (const invalid of [
			'OpenCode.app',
			'/Applications/../OpenCode.app',
			'/Applications/OpenCode',
		])
			expect(
				await computer.pressApplicationIcon(invalid, new AbortController().signal, () => true),
			).toBe(false)
		expect(iconCalls(helper)).toEqual([])
		expect(onPointer).not.toHaveBeenCalled()
	})

	it.each([{ x: 200_000 }, { y: Number.NaN }, { revision: '' }])(
		'does not preview or press an invalid native target %j',
		async (invalid) => {
			const { computer, helper, onPointer } = await prepare({
				locate_app_icon: () => ({ ...icon, ...invalid }),
			})
			expect(
				await computer.pressApplicationIcon(path, new AbortController().signal, () => true),
			).toBe(false)
			expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
			expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it.each(['lock', 'deny', 'abort'] as const)(
		'rechecks %s after previewing, before pressing',
		async (reason) => {
			const { computer, helper, monitor, onPointer } = await prepare()
			const controller = new AbortController()
			let allowed = true
			onPointer.mockImplementationOnce(() => {
				if (reason === 'lock') monitor.state_ = () => ({ ...baseState, desktop: 'Locked' })
				if (reason === 'deny') allowed = false
				if (reason === 'abort') controller.abort()
			})
			expect(await computer.pressApplicationIcon(path, controller.signal, () => allowed)).toBe(
				false,
			)
			expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
			expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', ...points })
		},
	)

	it('rechecks access at the actual native send boundary', async () => {
		const { computer, host, helper, onPointer } = await prepare()
		const ready = host.ready.bind(host)
		let allowed = true
		onPointer.mockImplementationOnce(() => {
			vi.spyOn(host, 'ready').mockImplementationOnce(async () => {
				allowed = false
				return ready()
			})
		})
		expect(
			await computer.pressApplicationIcon(path, new AbortController().signal, () => allowed),
		).toBe(false)
		expect(iconCalls(helper).map((call) => call.cmd)).toEqual(['locate_app_icon'])
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', ...points })
	})

	it.each(['mismatch', 'uncertain', 'unsupported'] as const)(
		'never reports or replays a %s press',
		async (result) => {
			const { computer, helper, onPointer } = await prepare({
				press_app_icon: () => {
					if (result !== 'mismatch')
						throw new A11yError(
							result === 'unsupported' ? 'unknown_command' : 'pointer_delivery_unknown',
							result,
						)
					return { done: true, x: points.x + 1, y: points.y }
				},
			})
			const before = helper.asked.length
			expect(
				await computer.pressApplicationIcon(path, new AbortController().signal, () => true),
			).toBe(false)
			expect(helper.asked.slice(before).map((call) => call.cmd)).toEqual([
				'locate_app_icon',
				'press_app_icon',
			])
			expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', ...points })
		},
	)
})

const simpleTree = (overrides: Record<string, unknown> = {}) => ({
	rev: 3,
	app: 'TextEdit',
	title: 'Untitled',
	pid: 7,
	total: 4,
	truncated: false,
	readMs: 12,
	nodes: [
		node(0, -1, 'AXWindow', 'Untitled'),
		node(1, 0, 'AXButton', 'Save', { actions: ['invoke'] }),
		node(2, 0, 'AXTextArea', '', { value: 'hello', actions: ['value'] }),
		node(3, 0, 'AXCheckBox', 'Wrap', { toggle: 'off', actions: ['toggle'] }),
	],
	...overrides,
})

describe('the host speaking to the helper', () => {
	it('sends no script, lists windows and reads a tree with fingerprints', async () => {
		const { host, helper } = setup({
			snapshot: () => simpleTree({ selectedText: 'ell' }),
		})
		const windows = await host.listWindows()
		expect(windows.map((w) => [w.processName, w.title, w.focused])).toEqual([
			['TextEdit', 'Untitled', true],
			['Finder', 'Documents', false],
		])
		const tree = await host.readTree({ windowId: '501' })
		expect(tree.nodes[1]?.fingerprint.runtimeId).toBe('7:1')
		expect(tree.selectedText).toBe('ell')
		expect(helper.asked[0]).toMatchObject({ cmd: 'windows' })
		expect(host.id).toBe('macos-ax')
	})

	const LAPTOP = { id: '1', x: 0, y: 0, width: 2880, height: 1800, scale: 2, primary: true }
	/** A helper whose greeting lists the displays, as this release's does, or one that does not. */
	function displayHelper(greeted: Record<string, unknown>) {
		const helper = new ScriptedHelper({ displays: () => ({ displays: [LAPTOP] }) }, greeted)
		const host = new MacA11yHost({ spawnHelper: () => helper })
		onTestFinished(() => host.close())
		const asked = () => helper.asked.filter(({ cmd }) => cmd === 'displays').length
		const widths = async () => (await host.listDisplays()).map((d) => d.bounds.width)
		return { host, helper, asked, widths }
	}

	it('takes the displays from the greeting and each announcement, without asking', async () => {
		const { host, helper, asked, widths } = displayHelper({ displays: [LAPTOP] })
		expect(await widths()).toEqual([2880])
		helper.say({ displays: [{ ...LAPTOP, width: 3360 }] })
		expect(await widths()).toEqual([3360])
		// A picture that does not fit is no reason to ask a helper that announces every change.
		host.forgetDisplays()
		expect(await widths()).toEqual([3360])
		expect(asked()).toBe(0)
	})

	it('asks an older helper once, and again when a picture no longer fits its answer', async () => {
		const { host, asked, widths } = displayHelper({})
		expect(await widths()).toEqual([2880])
		expect(await widths()).toEqual([2880])
		expect(asked()).toBe(1)
		host.forgetDisplays()
		await widths()
		expect(asked()).toBe(2)
	})

	it('reports permissions and the steps a person must take', async () => {
		const { host } = setup({
			permissions: () => ({
				accessibility: false,
				screenCapture: true,
				app: 'Namzu Computer Use',
				steps: [
					'System Settings > Privacy & Security > Accessibility: turn on "Namzu Computer Use".',
				],
			}),
		})
		const p = await host.permissions()
		expect(p.accessibility).toBe(false)
		expect(p.steps[0]).toContain('Accessibility')
	})

	it('accepts a window id as decimal or hex and refuses anything else', () => {
		expect(cgWindowId('501')).toBe(501)
		expect(cgWindowId('0x1f5')).toBe(501)
		expect(() => cgWindowId('abc')).toThrow(A11yError)
	})

	it('accepts a window id as a number as well, everywhere', async () => {
		expect(cgWindowId(501)).toBe(501)
		expect(() => cgWindowId(0)).toThrow(A11yError)
		expect(() => cgWindowId(1.5)).toThrow(A11yError)
		const { surface, helper, host } = setup({
			snapshot: () => simpleTree(),
			act: () => ({ done: true }),
		})
		const snap = await surface.uiSnapshot(501)
		expect(snap.windowId).toBe('501')
		expect(helper.asked.find((r) => r.cmd === 'snapshot')).toMatchObject({ hwnd: 501 })
		expect((await host.readTree({ windowId: 501 })).windowId).toBe('501')
		expect(await host.focus(502).catch(() => 'no')).toBeDefined()
		await host.seq(501)
		expect(helper.asked.filter((r) => r.cmd === 'seq').at(-1)).toMatchObject({ hwnd: 501 })
	})

	it('reads a capture the helper wrote and removes the file; refuses a path outside its folder', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'mac-cap-'))
		const file = join(dir, 'w501.png')
		writeFileSync(file, Buffer.from('png'))
		let reply: Record<string, unknown> = {
			path: file,
			width: 10,
			height: 20,
			via: 'screencapturekit',
		}
		const { host } = setup({ capture_window: () => reply })
		host.useCaptureDir(dir)
		const shot = await host.captureWindow('501')
		expect(shot.data.toString()).toBe('png')
		expect(existsSync(file)).toBe(false)
		reply = { path: '/etc/passwd', width: 1, height: 1, via: 'x' }
		await expect(host.captureWindow('501')).rejects.toMatchObject({
			code: 'bad_reply',
		})
	})
})

describe('the adapter views of a tree', () => {
	it.each([
		[true, 'on', ['checked']],
		[true, 'off', ['unchecked']],
		[true, 'mixed', ['mixed']],
		[true, undefined, undefined],
		[false, 'off', undefined],
	] as const)(
		'preserves explicit off evidence only on live snapshots (live=%s, toggle=%s)',
		async (live, toggle, states) => {
			const { surface } = setup(
				{
					snapshot: () =>
						simpleTree({
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								node(1, 0, 'AXCheckBox', 'Wrap', {
									actions: ['invoke', 'toggle'],
									toggle,
								}),
							],
						}),
				},
				live,
			)
			const snap = await surface.uiSnapshot('501')
			expect(snap.root.children?.[0]?.name).toBe('Wrap')
			expect(snap.root.children?.[0]?.states).toEqual(states)
		},
	)
	it.each([502, null])(
		'rejects successful RPCs reporting another focused window (%s)',
		async (focusedId) => {
			const { host } = setup({ focus: () => ({ focusedId }) })
			expect(await host.focus('501')).toEqual({
				ok: false,
				focusedId: focusedId === null ? null : '502',
			})
		},
	)
	it('lists windows as the host contract wants and focuses by id', async () => {
		const { surface } = setup({ focus: () => ({ ok: true, focusedId: 502 }) })
		const windows = await surface.listWindows()
		expect(windows[0]).toMatchObject({
			id: '501',
			app: 'TextEdit',
			pid: 7,
			focused: true,
		})
		expect(await surface.focusWindow('502')).toMatchObject({
			ok: true,
			focusedId: '502',
		})
	})

	it('can reach a deeply nested composer within the existing node budget', async () => {
		const nodes = [
			node(0, -1, 'AXWindow', 'Chat'),
			...Array.from({ length: 32 }, (_, i) => node(i + 1, i, 'AXGroup', '')),
			node(33, 32, 'AXTextArea', 'Message', { value: '', actions: ['value'] }),
		]
		const { surface } = setup({
			snapshot: ({ maxDepth, maxNodes }) => {
				expect(maxNodes).toBe(3000)
				return simpleTree({ nodes: nodes.slice(0, Number(maxDepth) + 1), total: nodes.length })
			},
		})
		const snapshot = await surface.uiSnapshot('501', { query: 'Message' })
		expect(JSON.stringify(snapshot.root)).toContain('set_value')
	})

	it('gives actionable controls refs that stay the same across snapshots', async () => {
		const { surface } = setup({ snapshot: () => simpleTree() })
		const a = await surface.uiSnapshot('501')
		const b = await surface.uiSnapshot('501')
		const refsOf = (s: typeof a) => (s.root.children ?? []).map((c) => c.ref)
		expect(refsOf(a)).toEqual(refsOf(b))
		const [save, area, wrap] = a.root.children ?? []
		expect(save).toMatchObject({
			role: 'AXButton',
			name: 'Save',
			actions: ['invoke'],
		})
		expect(save?.ref).toMatch(/^ax[0-9a-f]{8}$/)
		expect(area?.actions).toEqual(['set_value', 'focus'])
		expect(wrap?.actions).toEqual(['toggle'])
		expect(a.root.ref).toBe('')
		expect(a.app).toBe('TextEdit')
	})

	it.each([
		['AXTextField', 'AXSecureTextField', false],
		['AXTextField', 'AXSecureTextField', true],
		['AXSecureTextField', '', true],
	] as const)(
		'redacts secure fields (%s, %s, live=%s) and keeps focus available',
		async (role, className, live) => {
			const value = 'private fixture value'
			const { surface, helper } = setup(
				{
					snapshot: () =>
						simpleTree({
							selectedText: value,
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								node(1, 0, role, 'Code', { className, value, focused: true, actions: ['value'] }),
								node(2, 1, 'AXStaticText', value),
								node(3, 0, 'AXTextField', 'Alias', { value: 'Demo', actions: ['value'] }),
							],
						}),
					act: () => ({ done: true, after: value }),
				},
				live,
			)
			const snap = await surface.uiSnapshot('501')
			const [field, ordinary] = snap.root.children ?? []
			expect(field).toMatchObject({
				name: 'Code',
				actions: ['focus'],
				states: ['secure', 'focused'],
			})
			expect(field?.value).toBeUndefined()
			expect(snap.selectedText).toBeUndefined()
			expect(JSON.stringify(snap)).not.toContain(value)
			expect(ordinary).toMatchObject({
				name: 'Alias',
				value: 'Demo',
				actions: ['set_value', 'focus'],
			})
			const ref = field?.ref ?? ''
			expect(ref).toMatch(/^ax/)
			expect(await surface.uiAct(ref, 'set_value', 'dummy')).toMatchObject({
				ok: false,
				delivery: 'not_delivered',
			})
			expect(helper.asked.some((r) => r.cmd === 'act')).toBe(false)
			const focus = await surface.uiAct(ref, 'focus')
			expect(focus.ok).toBe(true)
			expect(focus.readBack).toBeUndefined()
		},
	)

	it('omits an unattributed selection alongside a secure field, including on filtered reads', async () => {
		const { surface } = setup({
			snapshot: () =>
				simpleTree({
					selectedText: 'private',
					nodes: [
						node(0, -1, 'AXWindow', 'Untitled'),
						node(1, 0, 'AXTextField', 'private', {
							className: 'AXSecureTextField',
							value: 'private',
						}),
						node(2, 0, 'AXButton', 'Back', { actions: ['invoke'] }),
					],
				}),
		})
		expect(JSON.stringify(await surface.uiSnapshot('501'))).not.toContain('private')
		expect((await surface.uiSnapshot('501', { query: 'Back' })).selectedText).toBeUndefined()
	})

	it('never writes through a public ref that became secure outside a filtered snapshot', async () => {
		let className = ''
		const { surface, helper } = setup({
			snapshot: () =>
				simpleTree({
					nodes: [
						node(0, -1, 'AXWindow', 'Untitled'),
						node(1, 0, 'AXTextField', 'Code', { className, value: '', actions: ['value'] }),
						node(2, 0, 'AXButton', 'Back', { actions: ['invoke'] }),
					],
				}),
		})
		const field = (await surface.uiSnapshot('501')).root.children?.[0]
		expect(field?.actions).toContain('set_value')
		className = 'AXSecureTextField'
		await surface.uiSnapshot('501', { query: 'Back' })
		expect(await surface.uiAct(field?.ref ?? '', 'set_value', 'dummy')).toMatchObject({
			ok: false,
			code: 'STALE_REF',
			delivery: 'not_delivered',
		})
		expect(helper.asked.at(-1)).toMatchObject({
			cmd: 'snapshot',
			root: fp('1', { role: 'AXTextField' }),
			maxNodes: 1,
		})
		expect(helper.asked.some((r) => r.cmd === 'act')).toBe(false)
	})

	it('still writes a normal text field after checking its current subrole', async () => {
		const { surface, helper } = setup({
			snapshot: (request) =>
				request.root
					? simpleTree({
							nodes: [
								node(0, -1, 'AXTextArea', '', {
									fp: fp('2', { role: 'AXTextArea' }),
									actions: ['value'],
								}),
							],
						})
					: simpleTree({ selectedText: 'ell' }),
			act: () => ({ done: true, verified: true, expected: 'Demo', after: 'Demo' }),
		})
		const snap = await surface.uiSnapshot('501')
		expect(snap.selectedText).toBe('ell')
		expect(
			await surface.uiAct(snap.root.children?.[1]?.ref ?? '', 'set_value', 'Demo'),
		).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			readBack: { observed: 'Demo' },
		})
		expect(helper.asked.filter((r) => r.cmd === 'act')).toHaveLength(1)
	})

	it('filters by role without the AX prefix and by query', async () => {
		const { surface } = setup({ snapshot: () => simpleTree() })
		const byRole = await surface.uiSnapshot('501', { role: 'button' })
		expect((byRole.root.children ?? []).map((c) => c.name)).toEqual(['Save'])
		const byQuery = await surface.uiSnapshot('501', { query: 'hello' })
		expect((byQuery.root.children ?? []).map((c) => c.role)).toEqual(['AXTextArea'])
	})

	it('passes through nameless wrapper groups', async () => {
		const tree = simpleTree({
			nodes: [
				node(0, -1, 'AXWindow', 'W'),
				node(1, 0, 'AXGroup', ''),
				node(2, 1, 'AXButton', 'Deep', { actions: ['invoke'] }),
			],
		})
		const { surface } = setup({ snapshot: () => tree })
		const snap = await surface.uiSnapshot('501')
		expect(snap.root.children?.map((c) => c.name)).toEqual(['Deep'])
	})

	it('outlines a large window and opens a region by its ref', async () => {
		const many = Array.from({ length: 450 }, (_, i) => node(i + 2, 1, 'AXStaticText', `row ${i}`))
		const big = simpleTree({
			nodes: [
				node(0, -1, 'AXWindow', 'Big'),
				node(1, 0, 'AXList', 'Rows', { actions: [] }),
				...many,
			],
			total: 452,
		})
		const region = simpleTree({
			nodes: [
				node(0, -1, 'AXList', 'Rows'),
				node(1, 0, 'AXButton', 'Row action', { actions: ['invoke'] }),
			],
		})
		const calls: Record<string, unknown>[] = []
		const { surface } = setup({
			snapshot: (r) => {
				calls.push(r)
				return r.root ? region : big
			},
		})
		const snap = await surface.uiSnapshot('501')
		expect(snap.outline).toBe(true)
		const list = snap.root.children?.[0]
		expect(list?.hiddenChildren).toBeGreaterThan(0)
		expect(list?.ref).toMatch(/^ax/)
		const opened = await surface.uiSnapshot(undefined, {
			root: list?.ref ?? '',
		})
		expect(opened.region).toBe(true)
		expect(calls[1]?.root).toMatchObject({ runtimeId: '7:1' })
		expect(opened.root.children?.[0]?.name).toBe('Row action')
	})

	it('shows a lazy menu as hidden children a person can open', async () => {
		const tree = simpleTree({
			nodes: [
				node(0, -1, 'AXWindow', 'W'),
				node(1, 0, 'AXMenuBar', '', { childCount: 1 }),
				node(2, 1, 'AXMenuBarItem', 'Format', {
					actions: ['invoke'],
					childCount: 1,
				}),
			],
		})
		const { surface } = setup({ snapshot: () => tree })
		const snap = await surface.uiSnapshot('501')
		const item = snap.root.children?.[0]?.children?.[0]
		expect(item).toMatchObject({ name: 'Format', hiddenChildren: 1 })
		expect(item?.ref).toMatch(/^ax/)
	})

	it('refuses a ref it never handed out, and a ref from another window', async () => {
		const { surface } = setup({ snapshot: () => simpleTree() })
		expect(await surface.uiAct('axdeadbeef', 'invoke')).toMatchObject({
			ok: false,
			code: 'STALE_REF',
		})
		const snap = await surface.uiSnapshot('501')
		await expect(
			surface.uiSnapshot('502', { root: snap.root.children?.[0]?.ref ?? '' }),
		).rejects.toThrow(/belongs to window 501/)
	})
})

describe('acting on controls', () => {
	it.each([true, false])(
		'requires native hit testing for an exposed control without focus (supported %s)',
		async (supported) => {
			const { surface, helper, onPointer } = setup(
				{
					windows: () => ({ windows: [{ ...WINDOWS[0], focused: false }] }),
					snapshot: () =>
						simpleTree({
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								node(1, 0, 'AXButton', 'Example', {
									rect: [300, 200, 100, 40],
									actions: ['invoke'],
								}),
							],
						}),
					...(supported
						? {
								invoke_visible: () => ({
									done: true,
									before: '0',
									after: '1',
									controlPoint: { hwnd: 501, x: 175, y: 110 },
								}),
							}
						: {}),
				},
				true,
			)
			const snap = await surface.uiSnapshot('501')
			const result = await surface.invokeVisible(snap.root.children?.[0]?.ref ?? '')
			expect(result.ok).toBe(supported)
			// Even a changed immediate read-back cannot establish the requested effect.
			if (supported)
				expect(result).toMatchObject({
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					readBack: { observed: '1' },
				})
			else
				expect(result).toEqual({
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: 'Update Namzu Computer Use to press a visible control in another window.',
				})
			expect(helper.asked.filter((r) => r.cmd === 'invoke_visible')).toEqual([
				expect.objectContaining({
					action: 'invoke',
					hwnd: 501,
					expectedPoint: { x: 175, y: 110 },
				}),
			])
			expect(
				helper.asked.some((r) =>
					['act', 'focus', 'click', 'click_foreground_window', 'press_at_point'].includes(
						String(r.cmd),
					),
				),
			).toBe(false)
			expect(onPointer).toHaveBeenCalledTimes(supported ? 2 : 1)
		},
	)
	it('does not mislabel an unsupported ordinary control action as a visible press failure', async () => {
		const { surface, helper } = setup(
			{
				snapshot: () => simpleTree(),
				act: () => ({ ok: false, code: 'unknown_command', message: 'Unsupported control action.' }),
			},
			true,
		)
		const snap = await surface.uiSnapshot('501')
		expect(await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')).toEqual({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: 'Unsupported control action.',
		})
		expect(helper.asked.some((r) => r.cmd === 'invoke_visible')).toBe(false)
	})
	it('cannot opt an ordinary background host into virtual presses through a ref', async () => {
		const { surface, helper } = setup({ snapshot: () => simpleTree() })
		const snap = await surface.uiSnapshot('501')
		expect(await surface.invokeVisible(snap.root.children?.[0]?.ref ?? '')).toMatchObject({
			ok: false,
		})
		expect(helper.asked.some((r) => r.cmd === 'invoke_visible')).toBe(false)
	})
	it('reports the live foreground AX target in global points, even when it moved since the snapshot', async () => {
		const { surface, helper, onPointer } = setup(
			{
				snapshot: () => simpleTree(),
				act: () => ({
					done: true,
					via: 'automationId',
					controlPoint: { hwnd: 501, x: -350.5, y: 127.25 },
				}),
			},
			true,
		)
		const snap = await surface.uiSnapshot('501')
		const result = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(helper.asked.filter((r) => r.cmd === 'act')).toEqual([
			expect.objectContaining({ hwnd: 501, action: 'invoke', reportControlPoint: true }),
		])
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'control', x: -350.5, y: 127.25 })
		expect(result).toEqual({ ok: true, delivery: 'delivered_unverified', retrySafety: 'unsafe' })
	})

	it.each([
		{ done: false, controlPoint: { hwnd: 501, x: 10, y: 40 } },
		{ done: true, verified: false, controlPoint: { hwnd: 501, x: 10, y: 40 } },
		{ done: true, controlPoint: { hwnd: 502, x: 10, y: 40 } },
		{ done: true, controlPoint: { hwnd: 501, x: '10', y: 40 } },
		{ done: true, controlPoint: { hwnd: 501, x: 10 } },
		{ done: true },
	])(
		'omits failed or ungrounded control signals without guessing from the ref (%j)',
		async (reply) => {
			const { surface, onPointer } = setup({ snapshot: () => simpleTree(), act: () => reply }, true)
			const snap = await surface.uiSnapshot('501')
			const result = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
			expect(result.ok).toBe(reply.done)
			expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it('keeps an ordinary AX action private even if the helper includes a point', async () => {
		const { surface, helper, onPointer } = setup({
			snapshot: () => simpleTree(),
			act: () => ({ done: true, controlPoint: { hwnd: 501, x: 10, y: 40 } }),
		})
		const snap = await surface.uiSnapshot('501')
		await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(helper.asked.find((r) => r.cmd === 'act')).not.toHaveProperty('reportControlPoint')
		expect(onPointer).not.toHaveBeenCalled()
	})

	it('drops a delayed control signal after cancellation and isolates overlay errors', async () => {
		const { surface, host, onPointer } = setup({ snapshot: () => simpleTree() }, true)
		const snap = await surface.uiSnapshot('501')
		const invoke = () => surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		const abort = new AbortController()
		const reply = { done: true, verified: true, controlPoint: { x: 0, y: 40 } }
		vi.spyOn(host, 'act')
			.mockImplementationOnce(async () => {
				abort.abort()
				return reply
			})
			.mockResolvedValueOnce(reply)
		await inCallScope(abort.signal, invoke)
		expect(onPointer).not.toHaveBeenCalled()
		onPointer.mockImplementationOnce(() => {
			throw new Error('overlay closed')
		})
		expect(await invoke()).toMatchObject({ ok: true, delivery: 'delivered_verified' })
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'control', x: 0, y: 40 })
	})

	it('presses by fingerprint and reports a read-back', async () => {
		const { surface, helper } = setup({
			snapshot: () => simpleTree(),
			act: () => ({
				done: true,
				before: '0',
				after: '1',
				expected: 'not 0',
				verified: true,
				via: 'runtimeId',
			}),
		})
		const snap = await surface.uiSnapshot('501')
		const wrap = snap.root.children?.[2]
		const result = await surface.uiAct(wrap?.ref ?? '', 'toggle')
		expect(result).toMatchObject({
			ok: true,
			delivery: 'delivered_verified',
			readBack: { observed: '1' },
		})
		const act = helper.asked.find((r) => r.cmd === 'act')
		expect(act).toMatchObject({
			hwnd: 501,
			action: 'toggle',
			fingerprint: { runtimeId: '7:3' },
		})
	})

	it('says not delivered when the control refuses', async () => {
		const { surface } = setup({
			snapshot: () => simpleTree(),
			act: () => ({
				done: false,
				detail: 'the control does not offer that action',
			}),
		})
		const snap = await surface.uiSnapshot('501')
		const result = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(result).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
	})

	it.each([
		['says it cannot tell', { done: false, delivery: 'unknown', detail: 'the app is busy' }],
		['names the system’s late answer, as an older one does', { done: false, axError: -25204 }],
	])(
		'never says nothing was done when the helper %s: a repeat could press twice',
		async (_case, reply) => {
			const { surface } = setup({ snapshot: () => simpleTree(), act: () => reply })
			const snap = await surface.uiSnapshot('501')

			expect(await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')).toMatchObject({
				ok: false,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
		},
	)

	it('keeps an answer it could not read after asking as one that may have been acted on', async () => {
		const { surface } = setup({
			snapshot: () => simpleTree(),
			act: () => {
				throw { code: 'bad_reply', message: 'garbled' }
			},
		})
		const snap = await surface.uiSnapshot('501')

		expect(await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')).toMatchObject({
			ok: false,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
	})

	it('turns the helper’s stale and ambiguous answers into typed failures', async () => {
		let code = 'STALE_REF'
		const { surface } = setup({
			snapshot: () => simpleTree(),
			act: () => {
				throw { code, message: 'gone' }
			},
		})
		const snap = await surface.uiSnapshot('501')
		const ref = snap.root.children?.[0]?.ref ?? ''
		expect(await surface.uiAct(ref, 'invoke')).toMatchObject({
			ok: false,
			code: 'STALE_REF',
		})
		code = 'AMBIGUOUS_TARGET'
		expect(await surface.uiAct(ref, 'invoke')).toMatchObject({
			ok: false,
			code: 'AMBIGUOUS_TARGET',
		})
	})

	it('surfaces the permission sentence when accessibility is off', async () => {
		const { surface } = setup({
			snapshot: () => {
				throw {
					code: 'accessibility_denied',
					message: 'Accessibility is off for Namzu Computer Use.',
				}
			},
		})
		await expect(surface.uiSnapshot('501')).rejects.toThrow(
			'Accessibility is off for Namzu Computer Use.',
		)
	})
})

describe('input to a captured window', () => {
	async function captured(
		handlers: Record<string, Handler> = {},
		verifyPointerOwner = false,
		pointPress?: unknown,
		liveVisualTarget?: () => LiveVisualTarget | undefined,
		imageWidth = 1200,
		previewPointer?: MacPointerPreview,
		liveDraftTarget?: () => LiveDraftTarget | undefined,
	) {
		const dir = mkdtempSync(join(tmpdir(), 'mac-cap-'))
		onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
		const png = Buffer.alloc(33)
		png.writeUInt32BE(0x89504e47, 0)
		png.writeUInt32BE(imageWidth, 16)
		png.writeUInt32BE(800, 20)
		const file = join(dir, 'w.png')
		const ctx = setup(
			{
				capture_window: () => {
					writeFileSync(file, png)
					return {
						path: file,
						width: 1200,
						height: 800,
						via: 'screencapturekit',
						pointPress,
						...(pointPress ? { modifiers: [] } : {}),
					}
				},
				click: () => ({ done: true }),
				scroll: () => ({ done: true }),
				type: () => ({ done: true }),
				key: () => ({ done: true }),
				...handlers,
			},
			verifyPointerOwner,
			liveVisualTarget,
			previewPointer,
			liveDraftTarget,
		)
		ctx.host.useCaptureDir(dir)
		const shot = await ctx.surface.captureWindow('501')
		return { ...ctx, shot }
	}

	it.each([
		['there', 'delivered_verified', 'stand in the field'],
		['missing', 'delivered_unverified', 'does not show'],
		['unknown', 'delivered_unverified', 'cannot be known'],
	])('says what the field read after typing: %s', async (readBack, delivery, detail) => {
		const { surface, shot } = await captured({ type: () => ({ done: true, readBack }) })

		const result = await surface.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'Hello',
			delivery_mode: 'foreground',
		})

		expect(result).toMatchObject({ delivery, retrySafety: 'unsafe' })
		expect(result?.detail).toContain(detail)
	})

	it.each([
		['before', 'target', 'not_delivered', 'safe'],
		['partway', 'target', 'delivered_unverified', 'unsafe'],
		['partway', 'person', 'delivered_unverified', 'unsafe'],
	])(
		'says how far text got when it stopped %s for the %s',
		async (stopped, cause, delivery, retrySafety) => {
			const { surface, shot } = await captured({
				type: () => ({ done: false, stopped, cause, typed: 3, total: 5 }),
			})

			const result = await surface.executeWindow(shot.captureId, {
				type: 'type_text',
				text: 'Hello',
				delivery_mode: 'foreground',
			})

			expect(result).toMatchObject({ delivery, retrySafety })
			if (stopped === 'partway') {
				// What was planned after it must not run on half a text.
				expect(result?.interrupted).toBe(true)
				expect(result?.detail).toContain('3 of 5 characters went out')
			}
		},
	)

	it('keeps the helper timestamp and held keys with each regular and sampled image', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'mac-cap-'))
		onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
		const path = join(dir, 'w.png')
		const data = Buffer.from('png')
		writeFileSync(path, data)
		const regular = {
			capturedAtMs: 12_345.75,
			modifiers: ['shift', 'command', 'option', 'control', 'fn'],
		}
		let sample = { capturedAtMs: 12_349, modifiers: ['option'] }
		const { host, surface } = setup({
			capture_window: () => ({
				path,
				width: 1200,
				height: 800,
				via: 'screencapturekit',
				...regular,
			}),
			focus: () => ({ focusedId: 501 }),
			sample_focused_window: () => ({
				png: data.toString('base64'),
				width: 1200,
				height: 800,
				...sample,
			}),
		})
		host.useCaptureDir(dir)
		const shot = await surface.captureWindow('501')
		expect(shot).toMatchObject(regular)
		const publishFirst = await surface.sampleFocusedWindow(shot.window)
		sample = { capturedAtMs: 12_351, modifiers: [] }
		const publishNext = await surface.sampleFocusedWindow(shot.window)
		expect(publishFirst?.()).toMatchObject({ capturedAtMs: 12_349, modifiers: ['option'] })
		expect(publishNext?.()).toMatchObject(sample)
	})

	it.each([
		{},
		{ capturedAtMs: -1, modifiers: ['command', 'unknown'] },
		{ capturedAtMs: '123', modifiers: 'shift' },
		{ capturedAtMs: Number.MAX_SAFE_INTEGER + 1, modifiers: ['fn', 'fn'] },
		{ capturedAtMs: null, modifiers: [42] },
	])('omits absent or malformed capture observations %#', async (metadata) => {
		const { surface, shot } = await captured({
			focus: () => ({ focusedId: 501 }),
			sample_focused_window: () => ({
				png: Buffer.from('png').toString('base64'),
				width: 1200,
				height: 800,
				...metadata,
			}),
		})
		const publish = await surface.sampleFocusedWindow(shot.window)
		for (const frame of [shot, publish?.()]) {
			expect(frame).toBeDefined()
			expect(frame).not.toHaveProperty('capturedAtMs')
			expect(frame).not.toHaveProperty('modifiers')
		}
	})

	it('distinguishes unavailable modifier state from an empty list independently of capture time', async () => {
		let metadata: Record<string, unknown> = { capturedAtMs: 0, modifiers: ['unexpected'] }
		const { host } = setup({
			sample_focused_window: () => ({
				png: Buffer.from('png').toString('base64'),
				width: 1200,
				height: 800,
				...metadata,
			}),
		})
		const first = await host.sampleFocusedWindow('501', 7, 'Untitled')
		expect(first).toHaveProperty('capturedAtMs', 0)
		expect(first).not.toHaveProperty('modifiers')
		metadata = { capturedAtMs: -2, modifiers: [] }
		const second = await host.sampleFocusedWindow('501', 7, 'Untitled')
		expect(second).not.toHaveProperty('capturedAtMs')
		expect(second).toHaveProperty('modifiers', [])
	})

	it('turns capture pixels into global points (window origin plus offset over the scale)', async () => {
		const { surface, helper, shot, onPointer } = await captured()
		await surface.executeWindow(shot.captureId, {
			type: 'mouse_click',
			at: { x: 200, y: 100 },
			button: 'left',
			count: 2,
		})
		const click = helper.asked.find((r) => r.cmd === 'click')
		// window at (100,100) physical, 1200x800 capture of a 1200x800 window, scale 2
		expect(click).toMatchObject({ hwnd: 501, x: 150, y: 100, count: 2 })
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'click', x: 150, y: 100 })
		await surface.executeWindow(shot.captureId, {
			type: 'mouse_drag',
			from: { x: 200, y: 100 },
			to: { x: 501, y: 350 },
			button: 'left',
		})
		expect(onPointer).toHaveBeenLastCalledWith({ kind: 'drag', x: 300.5, y: 225 })
	})

	it('checks the target on each foreground key and stops on the first mismatched focus reply', async () => {
		let checks = 0
		const { surface, helper, shot } = await captured({
			focus: () => ({ focusedId: ++checks < 3 ? 501 : 502 }),
		})
		const press = () =>
			surface.executeWindow(shot.captureId, {
				type: 'key',
				keys: 'Backspace',
				delivery_mode: 'foreground',
			})
		for (let i = 0; i < 2; i++) expect((await press())?.delivery).toBe('delivered_unverified')
		expect(await press()).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
		expect(checks).toBe(3)
		expect(
			helper.asked.filter((item) => item.cmd === 'focus').map((item) => item.verifyOnly),
		).toEqual([true, true, true])
		expect(helper.asked.filter((item) => item.cmd === 'key')).toHaveLength(2)
	})

	it('does not type into a sibling window or reclaim a window the person left', async () => {
		let active = true
		const { surface, helper, shot } = await captured({
			windows: () => ({ windows: WINDOWS.map((w) => ({ ...w, focused: active === w.focused })) }),
			focus: () => ({ focusedId: 502 }),
		})
		const type = () =>
			surface.executeWindow(shot.captureId, {
				type: 'type_text',
				text: 'Hello',
				delivery_mode: 'foreground',
			})
		expect((await type())?.delivery).toBe('not_delivered')
		active = false
		expect((await type())?.delivery).toBe('not_delivered')
		expect(helper.asked.filter((item) => item.cmd === 'focus')).toHaveLength(1)
		expect(helper.asked.some((item) => item.cmd === 'type')).toBe(false)
	})

	const field = (overrides = {}) =>
		node(1, 0, 'AXTextArea', '', {
			focused: true,
			rect: [200, 180, 400, 40],
			...overrides,
		})
	const draft = { type: 'type_text', text: ' more', delivery_mode: 'foreground' } as const
	const focusedTree = () => simpleTree({ nodes: [node(0, -1, 'AXWindow', ''), field()] })

	describe('foreground text preview and single-use live drafts', () => {
		async function fixture(oldReadbacks = 0, stamp?: string) {
			let remaining = oldReadbacks
			const time = vi.spyOn(Date, 'now').mockReturnValue(100)
			const ticks = vi.spyOn(performance, 'now').mockReturnValue(10)
			onTestFinished(() => {
				time.mockRestore()
				ticks.mockRestore()
			})
			const onPosted = vi.fn()
			const target = {
				windowId: '501',
				pid: 7,
				app: 'TextEdit',
				expiresAt: 4100,
				x: 299.5,
				y: 200,
				text: ' more',
				onPosted,
				...(stamp ? { stamp } : {}),
			}
			const current = vi.fn((): LiveDraftTarget | undefined => target)
			const preview = vi.fn(async () => true)
			const state = {
				value: 'Hello there',
				inputRevision: 17,
				focusedId: 501,
				front: 501,
				field: {} as Record<string, unknown>,
				tree: {} as Record<string, unknown>,
				windows: WINDOWS,
			}
			const type = vi.fn((req: Record<string, unknown>) => {
				state.value = stamp ? state.value + req.text : `Hello${req.text} there`
				return { done: true }
			})
			const ctx = await captured(
				{
					windows: () => ({ windows: state.windows }),
					focus: () => ({ focusedId: state.focusedId }),
					presence: () => ({
						front: { pid: 7, windowId: state.front, app: 'TextEdit' },
						inputRevision: state.inputRevision,
					}),
					snapshot: () =>
						simpleTree({
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								field({
									actions: ['value'],
									value: type.mock.calls.length && remaining-- > 0 ? 'Hello there' : state.value,
									...state.field,
								}),
							],
							...state.tree,
						}),
					type,
					draft_boundary: () => ({ atEnd: true, boundary: 'word', stamp: 'a'.repeat(64) }),
				},
				true,
				{ version: 1, revision: 17 },
				undefined,
				1200,
				preview,
				current,
			)
			const run = () =>
				ctx.surface.executeWindow(ctx.shot.captureId, { ...draft, text: target.text })
			return { ...ctx, preview, state, onPosted, target, type, current, time, ticks, run }
		}

		it.each([true, false])(
			'requires the original caret after the pointer preview (match=%s)',
			async (match) => {
				const f = await fixture(0, (match ? 'a' : 'b').repeat(64))
				expect((await f.run())?.delivery).toBe(match ? 'delivered_verified' : 'not_delivered')
				expect(f.type).toHaveBeenCalledTimes(match ? 1 : 0)
				const commands = f.helper.asked.map((r) => r.cmd)
				expect(commands).toContain('draft_boundary')
				if (match) expect(commands.indexOf('draft_boundary')).toBeLessThan(commands.indexOf('type'))
			},
		)
		it('does not verify a stamped append that landed in the middle of the field', async () => {
			const f = await fixture(0, 'a'.repeat(64))
			f.type.mockImplementationOnce(() => {
				f.state.value = 'Hello more there'
				return { done: true }
			})
			expect(await f.run()).toMatchObject({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
			expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(false)
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect(f.type).toHaveBeenCalledOnce()
		})

		it.each(['same', 'revoked', 'moved', 'focus', 'wall', 'monotonic'] as const)(
			'reads the same field for at most a second after a near-expiry write (%s)',
			async (mode) => {
				const f = await fixture(1, 'a'.repeat(64))
				const claimDraftWrite = vi.fn(() => true)
				Object.assign(f.target, { claimDraftWrite })
				f.target.expiresAt = 101
				f.type.mockImplementationOnce(() => {
					f.state.value += f.target.text
					f.time.mockReturnValue(mode === 'wall' ? 1100 : 125)
					f.ticks.mockReturnValue(mode === 'monotonic' ? 1010 : 35)
					if (mode === 'revoked') f.current.mockReturnValue(undefined)
					if (mode === 'moved') f.state.inputRevision++
					if (mode === 'focus') f.state.focusedId = 502
					return { done: true }
				})
				expect(await f.run()).toMatchObject({
					delivery: mode === 'same' ? 'delivered_verified' : 'delivered_unverified',
					retrySafety: 'unsafe',
				})
				expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(mode === 'same')
				expect((await f.run())?.delivery).toBe('not_delivered')
				expect(claimDraftWrite).toHaveBeenCalledOnce()
				expect(claimDraftWrite).toHaveBeenCalledBefore(f.type)
				expect(f.type).toHaveBeenCalledOnce()
			},
		)

		it.each(['refused', 'error', 'expired', 'revoked during claim'] as const)(
			'cannot claim a stale or revoked draft at the socket (%s)',
			async (mode) => {
				const f = await fixture()
				const claimDraftWrite = vi.fn(() => {
					if (mode === 'error') throw new Error('revoked')
					if (mode === 'revoked during claim') f.current.mockReturnValue(undefined)
					return mode !== 'refused'
				})
				Object.assign(f.target, { claimDraftWrite })
				const send = f.host.typeText.bind(f.host)
				vi.spyOn(f.host, 'typeText').mockImplementationOnce((...args) => {
					if (mode === 'expired') f.time.mockReturnValue(f.target.expiresAt)
					return send(...args)
				})
				expect((await f.run())?.delivery).toBe('not_delivered')
				expect(claimDraftWrite).toHaveBeenCalledTimes(mode === 'expired' ? 0 : 1)
				expect(f.type).not.toHaveBeenCalled()
				expect(f.onPosted).not.toHaveBeenCalled()
			},
		)

		it('rechecks a late field value without duplicating the insertion', async () => {
			const f = await fixture(2)
			expect(await f.run()).toMatchObject({ delivery: 'delivered_verified' })
			expect(f.type).toHaveBeenCalledOnce()
			expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(true)
		})

		it('previews the actual point, inserts the literal once and verifies the surrounding text', async () => {
			const f = await fixture()
			f.target.text = ' Click "Send". Merhaba! '
			f.preview.mockImplementationOnce(async () => {
				expect(f.type).not.toHaveBeenCalled()
				expect((await f.run())?.delivery).toBe('not_delivered')
				return true
			})
			expect(await f.run()).toMatchObject({ delivery: 'delivered_verified', retrySafety: 'unsafe' })
			expect(f.preview).toHaveBeenCalledExactlyOnceWith({ x: 149.75, y: 100 }, true)
			expect(f.type).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ hwnd: 501, text: f.target.text }),
			)
			expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(true)
			expect(
				f.helper.asked.filter((r) => r.cmd === 'focus').every((r) => r.verifyOnly === true),
			).toBe(true)
			expect(f.helper.asked.some((r) => ['click', 'act', 'key'].includes(String(r.cmd)))).toBe(
				false,
			)
			const next = await f.surface.captureWindow('501')
			const replay = await f.surface.executeWindow(next.captureId, {
				...draft,
				text: f.target.text,
			})
			expect(replay?.delivery).toBe('not_delivered')
			expect(f.type).toHaveBeenCalledTimes(1)
		})

		it.each(['AXTextField', 'AXSearchField'])('checks a literal in an empty %s', async (role) => {
			const f = await fixture()
			f.target.text = '/help'
			f.state.field = { role, fp: fp('1', { role }) }
			f.state.value = ''
			f.type.mockImplementationOnce(() => {
				f.state.value = f.target.text
				return { done: true }
			})
			expect((await f.run())?.delivery).toBe('delivered_verified')
			expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(true)
		})

		it('consumes a required target that was revoked before the first check', async () => {
			const f = await fixture()
			f.current.mockImplementationOnce(() => {
				throw new Error('revoked')
			})
			expect((await f.run())?.delivery).toBe('not_delivered')
			f.current.mockReturnValue(undefined)
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect(f.type).not.toHaveBeenCalled()
		})

		it.each([
			'window',
			'pid',
			'app',
			'point',
			'expiry',
			'future',
			'different literal',
			'background',
			'key',
		] as const)('refuses a mismatched draft before preview (%s)', async (mode) => {
			const f = await fixture()
			switch (mode) {
				case 'window':
					f.target.windowId = '502'
					break
				case 'pid':
					f.target.pid = 8
					break
				case 'app':
					f.target.app = 'Finder'
					break
				case 'point':
					f.target.x = 101
					break
				case 'expiry':
					f.target.expiresAt = 100
					break
				case 'future':
					f.target.expiresAt = 5101
					break
				case 'different literal':
					f.target.text = 'more'
					break
			}
			const outcome = await f.surface.executeWindow(
				f.shot.captureId,
				mode === 'key'
					? { type: 'key', keys: 'enter', delivery_mode: 'foreground' }
					: mode === 'background'
						? { type: 'type_text', text: draft.text }
						: draft,
			)
			expect(outcome?.delivery).toBe('not_delivered')
			expect(f.preview).not.toHaveBeenCalled()
			expect(f.type).not.toHaveBeenCalled()
			expect(f.helper.asked.some((r) => r.cmd === 'key')).toBe(false)
		})

		it.each([
			'',
			'  ',
			'ok\n',
			'ok\r',
			'ok\t',
			'ok\u202e',
			'\u200b',
			'x\u00a0y',
			'x'.repeat(241),
			`${'x'.repeat(15)}🐱`,
		])('refuses nonliteral, unrepresentable or oversized live text %#', async (text) => {
			const f = await fixture()
			f.target.text = text
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect(f.type).not.toHaveBeenCalled()
		})

		it.each([
			'refused',
			'expired',
			'monotonic expiry',
			'replaced',
			'revoked',
			'changed text',
			'selection',
			'user input',
			'focus',
			'front window',
			'other field',
			'secure',
			'protected ancestor',
			'read-only',
			'stale value',
			'covered',
			'recaptured',
			'truncated',
		] as const)('rechecks after the preview and refuses %s', async (reason) => {
			const f = await fixture()
			const { state } = f
			f.preview.mockImplementationOnce(async () => {
				switch (reason) {
					case 'refused':
						return false
					case 'expired':
						f.time.mockReturnValue(f.target.expiresAt)
						break
					case 'monotonic expiry':
						f.ticks.mockReturnValue(5000)
						break
					case 'replaced':
						f.current.mockReturnValue({ ...f.target })
						break
					case 'revoked':
						f.current.mockReturnValue(undefined)
						break
					case 'changed text':
						f.target.text = 'different'
						break
					case 'selection':
						state.tree.selectedText = 'Hello'
						break
					case 'user input':
						state.inputRevision++
						break
					case 'focus':
						state.focusedId = 502
						break
					case 'front window':
						state.front = 502
						break
					case 'other field':
						state.field.fp = fp('2', { role: 'AXTextArea' })
						break
					case 'secure':
						state.field.className = 'AXSecureTextField'
						break
					case 'protected ancestor':
						state.tree.nodes = [
							node(0, -1, 'AXWindow', 'Password'),
							field({ actions: ['value'], value: state.value }),
						]
						break
					case 'read-only':
						state.field.actions = []
						break
					case 'stale value':
						state.value = 'Other text'
						break
					case 'covered':
						state.windows = WINDOWS.map((w) => ({ ...w, z: 1 - w.z }))
						break
					case 'recaptured':
						await f.surface.captureWindow('501')
						break
					case 'truncated':
						state.tree.truncated = true
						break
				}
				return true
			})
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect(f.preview).toHaveBeenCalledOnce()
			expect(f.type).not.toHaveBeenCalled()
			expect(f.onPosted).not.toHaveBeenCalled()
		})

		it('checks for revocation at the socket write and does not downgrade the captured action', async () => {
			const f = await fixture()
			const send = f.host.typeText.bind(f.host)
			vi.spyOn(f.host, 'typeText').mockImplementationOnce((...args) => {
				f.current.mockReturnValue(undefined)
				return send(...args)
			})
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect((await f.run())?.delivery).toBe('not_delivered')
			expect(f.type).not.toHaveBeenCalled()
			expect(f.onPosted).not.toHaveBeenCalled()
		})

		it.each(['lost reply', 'wrong text', 'replacement', 'unchanged', 'unconfirmed'] as const)(
			'never retries an uncertain post (%s)',
			async (mode) => {
				const f = await fixture()
				f.type.mockImplementationOnce(() => {
					if (mode === 'lost reply') throw new Error('timeout')
					if (mode === 'wrong text') f.state.value = 'Hello less there'
					if (mode === 'replacement') f.state.value = 'Other more there'
					return { done: mode !== 'unconfirmed' }
				})
				expect(await f.run()).toMatchObject({
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
				})
				expect(f.onPosted).toHaveBeenCalledExactlyOnceWith(false)
				expect((await f.run())?.delivery).toBe('not_delivered')
				expect(f.type).toHaveBeenCalledOnce()
			},
		)

		it.each([true, false])(
			'awaits an ordinary foreground field preview (accepted %s)',
			async (accepted) => {
				const f = await fixture()
				f.current.mockReturnValue(undefined)
				f.preview.mockImplementationOnce(async () => {
					expect(f.type).not.toHaveBeenCalled()
					return accepted
				})
				expect((await f.run())?.delivery).toBe(accepted ? 'delivered_unverified' : 'not_delivered')
				expect(f.preview).toHaveBeenCalledExactlyOnceWith({ x: 200, y: 100 }, true)
				expect(f.type).toHaveBeenCalledTimes(accepted ? 1 : 0)
			},
		)
	})

	it('shows the field from the live typing check once, without another read, click or cursor input', async () => {
		const clock = vi.spyOn(performance, 'now').mockReturnValue(10)
		onTestFinished(() => clock.mockRestore())
		const { surface, helper, shot, onPointer } = await captured({ snapshot: focusedTree }, true)
		await surface.uiSnapshot('501')
		expect(onPointer).not.toHaveBeenCalled()
		await surface.executeWindow(shot.captureId, draft)
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', x: 200, y: 100 })
		expect(helper.asked.filter((r) => r.cmd === 'snapshot')).toHaveLength(1)
		expect(helper.asked.filter((r) => r.cmd === 'type')).toEqual([
			expect.objectContaining({ hwnd: 501, text: ' more' }),
		])
		expect(helper.asked.some((r) => ['click', 'move', 'act', 'key'].includes(String(r.cmd)))).toBe(
			false,
		)
		await surface.executeWindow(shot.captureId, draft)
		await surface.uiSnapshot('501')
		clock.mockReturnValue(5010)
		await surface.executeWindow(shot.captureId, draft)
		expect(onPointer).toHaveBeenCalledTimes(1)
	})

	it.each(['ordinary host', 'background', 'focus refused', 'recaptured', 'key', 'type failed'])(
		'never shows a live field hint for %s',
		async (mode) => {
			const { surface, shot, onPointer } = await captured(
				{
					snapshot: focusedTree,
					focus: () => ({ focusedId: mode === 'focus refused' ? 502 : 501 }),
					type: () => {
						if (mode === 'type failed') throw new A11yError('unavailable', 'type failed')
						return { done: true }
					},
				},
				mode !== 'ordinary host',
			)
			await surface.uiSnapshot('501')
			if (mode === 'key')
				await surface.executeWindow(shot.captureId, {
					type: 'key',
					keys: 'cmd+right',
					delivery_mode: 'foreground',
				})
			const frame = mode === 'recaptured' ? await surface.captureWindow('501') : shot
			const delivery = surface.executeWindow(
				frame.captureId,
				mode === 'background' ? { type: 'type_text', text: draft.text } : draft,
			)
			if (mode === 'type failed') await expect(delivery).rejects.toThrow('type failed')
			else await delivery
			expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it.each([
		['no focus', [field({ focused: false })], {}],
		['ambiguous focus', [field(), field({ index: 2 })], {}],
		['hidden', [field({ offscreen: true })], {}],
		['secure', [field({ role: 'AXSecureTextField' })], {}],
		['disabled', [field({ enabled: false })], {}],
		['outside', [field({ rect: [0, 0, 10, 10] })], {}],
		['different owner', [field()], { pid: 8 }],
		['incomplete', [field()], { truncated: true }],
	] as const)('skips a typing pointer for %s', async (_, fields, extra) => {
		const { surface, shot, onPointer } = await captured(
			{
				snapshot: () => simpleTree({ nodes: [node(0, -1, 'AXWindow', ''), ...fields], ...extra }),
			},
			true,
		)
		await surface.uiSnapshot('501')
		await surface.executeWindow(shot.captureId, draft)
		expect(onPointer).not.toHaveBeenCalled()
	})

	it('scrolls, types and presses keys through the helper', async () => {
		const { surface, helper, shot, onPointer } = await captured()
		await surface.executeWindow(shot.captureId, {
			type: 'scroll',
			at: { x: 0, y: 0 },
			direction: 'down',
			amount: 3,
		})
		await surface.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'héllo',
		})
		await surface.executeWindow(shot.captureId, { type: 'key', keys: 'cmd+a' })
		expect(helper.asked.find((r) => r.cmd === 'scroll')).toMatchObject({
			direction: 'down',
			amount: 3,
		})
		expect(helper.asked.find((r) => r.cmd === 'type')).toMatchObject({
			text: 'héllo',
		})
		expect(helper.asked.find((r) => r.cmd === 'key')).toMatchObject({
			code: 0,
			flags: ['command'],
		})
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'scroll', x: 50, y: 50 })
	})

	it('routes only opted-in window pointer actions through the foreground owner check', async () => {
		const { surface, helper, shot, onPointer } = await captured(
			{
				click_foreground_window: () => ({ done: true }),
			},
			true,
		)
		const drag = await surface.executeWindow(shot.captureId, {
			type: 'mouse_drag',
			from: { x: 200, y: 100 },
			to: { x: 501, y: 350 },
			button: 'left',
		})
		expect(drag?.delivery).toBe('delivered_unverified')
		expect(helper.asked.find((r) => r.cmd === 'click_foreground_window')).toMatchObject({
			hwnd: 501,
			x: 150,
			y: 100,
			to: { x: 300.5, y: 225 },
		})
		expect(helper.asked.some((r) => r.cmd === 'click')).toBe(false)
		expect(onPointer).toHaveBeenCalledOnce()
	})

	const left = { type: 'mouse_click', at: { x: 203, y: 105 }, button: 'left' } as const
	const supported = { version: 1, revision: 0 }

	it.each([
		'point',
		'visual',
		'right',
		'expired',
		'replaced',
		'covered',
		'failed preview',
		'aborted preview',
	] as const)(
		'previews the captured window point once and refuses stale input (%s)',
		async (mode) => {
			const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
			onTestFinished(() => clock.mockRestore())
			const abort = new AbortController()
			const onRefused = vi.fn()
			const visual = {
				onRefused,
				windowId: '501',
				pid: 7,
				x: 303.25,
				y: 205.25,
				imageWidth: 1200,
				imageHeight: 800,
				label: 'Choice',
				expiresAt: 4000,
			}
			const hasVisual = mode !== 'point' && mode !== 'right'
			let covered = false
			const order: string[] = []
			const preview = vi.fn(async () => {
				order.push('preview')
				if (mode === 'expired') clock.mockReturnValue(4000)
				if (mode === 'replaced') visual.label = 'Changed'
				if (mode === 'covered') covered = true
				if (mode === 'failed preview') throw new Error('overlay unavailable')
				if (mode === 'aborted preview') abort.abort()
				return true
			})
			const press = ({ cmd }: Record<string, unknown>) => {
				order.push(String(cmd))
				return { done: true, hwnd: 501, observation: 'changed' }
			}
			const { surface, shot, helper, onPointer } = await captured(
				{
					windows: () => ({ windows: covered ? [{ ...WINDOWS[1], z: -1 }, ...WINDOWS] : WINDOWS }),
					press_visual_point: press,
					press_at_point: press,
					click_foreground_window: press,
				},
				true,
				{ ...supported, token: '12345678-1234-1234-1234-123456789abc' },
				hasVisual ? () => visual : undefined,
				1200,
				preview,
			)
			const result = await inCallScope(abort.signal, () =>
				surface.executeWindow(
					shot.captureId,
					mode === 'right' ? { ...left, button: 'right' } : left,
				),
			)
			const point = hasVisual ? { x: 151.625, y: 102.625 } : { x: 151.5, y: 102.5 }
			expect(preview).toHaveBeenCalledExactlyOnceWith(point, false)
			const sent = mode === 'point' || mode === 'visual' || mode === 'right'
			expect(result?.delivery).toBe(sent ? 'delivered_unverified' : 'not_delivered')
			expect(onRefused).toHaveBeenCalledTimes(sent || mode === 'aborted preview' ? 0 : 1)
			if (mode === 'expired' || mode === 'replaced') expect(onRefused).toHaveBeenCalledWith('frame')
			if (mode === 'covered') expect(onRefused).toHaveBeenCalledWith('owner')
			if (mode === 'failed preview') expect(onRefused).toHaveBeenCalledWith()
			if (sent) {
				expect(order).toEqual([
					'preview',
					mode === 'visual'
						? 'press_visual_point'
						: mode === 'right'
							? 'click_foreground_window'
							: 'press_at_point',
				])
				expect(onPointer).toHaveBeenCalledExactlyOnceWith({
					kind: mode === 'right' ? 'click' : 'control',
					...point,
				})
			} else {
				expect(order).toEqual(['preview'])
				expect(onPointer).not.toHaveBeenCalled()
			}
			expect(helper.asked.some(({ cmd }) => cmd === 'click' || cmd === 'act')).toBe(false)
		},
	)

	it('dispatches a verified live visual target once at the original point', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(1000)
		const token = '12345678-1234-1234-1234-123456789abc'
		const onPosted = vi.fn()
		const onRefused = vi.fn()
		const visual = {
			imageWidth: 1200,
			imageHeight: 800,
			onPosted,
			onRefused,
			windowId: '501',
			pid: 7,
			x: 303.25,
			y: 205.25,
			label: '1. İlk seçenek',
			expiresAt: 4000,
		}
		const { surface, helper, shot } = await captured(
			{ press_visual_point: () => ({ done: true, hwnd: 501, observation: 'changed' }) },
			true,
			{ version: 1, revision: 4, token },
			() => visual,
		)
		expect(await surface.executeWindow(shot.captureId, left)).toEqual({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(helper.asked.filter((r) => r.cmd === 'press_visual_point')).toEqual([
			expect.objectContaining({
				hwnd: 501,
				x: 151.625,
				y: 102.625,
				token,
				revision: 4,
				label: visual.label,
				expiresAt: 4000,
			}),
		])
		expect(onPosted).toHaveBeenCalledExactlyOnceWith('changed')
		expect(onRefused).not.toHaveBeenCalled()
		expect(helper.asked.some((r) => r.cmd === 'press_at_point' || r.cmd === 'click')).toBe(false)
		await expect(surface.executeWindow(shot.captureId, left)).rejects.toThrow(/out of date/)
		vi.restoreAllMocks()
	})
	it.each([
		[302, 600, true],
		[303, 600, true],
		[304, 600, false],
		[302, 1200, false],
		[303, 0, false],
	])('checks the exact SDK projection of x=%i at width %i', async (x, imageWidth, accepted) => {
		const { surface, helper, shot } = await captured(
			{ press_visual_point: () => ({ done: true, hwnd: 501, observation: 'changed' }) },
			true,
			{ version: 1, revision: 4, token: '12345678-1234-1234-1234-123456789abc' },
			() => ({
				windowId: '501',
				pid: 7,
				imageWidth,
				imageHeight: 400,
				x,
				y: 204,
				label: 'Target',
				expiresAt: Date.now() + 3000,
			}),
		)
		const result = await surface.executeWindow(shot.captureId, left)
		expect(result?.delivery).toBe(accepted ? 'delivered_unverified' : 'not_delivered')
		const sent = helper.asked.filter((request) => request.cmd === 'press_visual_point')
		expect(sent).toHaveLength(accepted ? 1 : 0)
		if (accepted) expect(sent[0]).toMatchObject({ x: x / 2, y: 102 })
	})
	it('matches the producer’s center-based fractional projection', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(1000)
		const onPosted = vi.fn()
		const visual = {
			imageWidth: 800,
			imageHeight: 800,
			windowId: '501',
			pid: 7,
			x: 303.25,
			y: 205.25,
			label: 'Target',
			expiresAt: 4000,
			onPosted,
		}
		const { surface, shot } = await captured(
			{ press_visual_point: () => ({ done: true, hwnd: 501, observation: 'changed' }) },
			true,
			{ version: 1, revision: 4, token: '12345678-1234-1234-1234-123456789abc' },
			() => visual,
			800,
		)
		expect(
			await surface.executeWindow(shot.captureId, { ...left, at: { x: 135, y: 105 } }),
		).toMatchObject({ delivery: 'delivered_unverified' })
		expect(onPosted).toHaveBeenCalledExactlyOnceWith('changed')
		vi.restoreAllMocks()
	})
	it.each(['unchanged', 'unknown'] as const)(
		'reports %s without claiming a verified effect',
		async (observation) => {
			vi.spyOn(Date, 'now').mockReturnValue(1000)
			const onPosted = vi.fn(() => {
				throw new Error('observer')
			})
			const visual = {
				onRefused: vi.fn(),
				imageWidth: 1200,
				imageHeight: 800,
				windowId: '501',
				pid: 7,
				x: 303,
				y: 205,
				label: 'Target',
				expiresAt: 4000,
				onPosted,
			}
			const { surface, shot } = await captured(
				{ press_visual_point: () => ({ done: true, hwnd: 501, observation }) },
				true,
				{ version: 1, revision: 4, token: '12345678-1234-1234-1234-123456789abc' },
				() => visual,
			)
			expect(await surface.executeWindow(shot.captureId, left)).toEqual({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
			expect(onPosted).toHaveBeenCalledExactlyOnceWith(observation)
			expect(visual.onRefused).not.toHaveBeenCalled()
			vi.restoreAllMocks()
		},
	)
	it.each(['bad window', 'bad observation', 'aborted', 'op_timeout', 'helper_exited'])(
		'does not notify a nonverified or %s dispatch',
		async (reason) => {
			vi.spyOn(Date, 'now').mockReturnValue(1000)
			const abort = new AbortController()
			const onPosted = vi.fn()
			const visual = {
				onRefused: vi.fn(),
				imageWidth: 1200,
				imageHeight: 800,
				windowId: '501',
				pid: 7,
				x: 303,
				y: 205,
				label: 'Target',
				expiresAt: 4000,
				onPosted,
			}
			const { surface, shot } = await captured(
				{
					press_visual_point: () => {
						if (reason === 'aborted') abort.abort()
						if (reason === 'op_timeout' || reason === 'helper_exited')
							return { ok: false, code: reason }
						return {
							done: true,
							hwnd: reason === 'bad window' ? 502 : 501,
							observation: reason === 'bad observation' ? 'wrong' : 'changed',
						}
					},
				},
				true,
				{ version: 1, revision: 4, token: '12345678-1234-1234-1234-123456789abc' },
				() => visual,
			)
			if (reason === 'aborted')
				await expect(
					inCallScope(abort.signal, () => surface.executeWindow(shot.captureId, left)),
				).rejects.toThrow()
			else
				expect(await surface.executeWindow(shot.captureId, left)).toMatchObject({
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
				})
			expect(onPosted).not.toHaveBeenCalled()
			expect(visual.onRefused).not.toHaveBeenCalled()
			vi.restoreAllMocks()
		},
	)
	it.each([
		'pointer_target_unverified',
		'bad_request',
		'accessibility_denied',
		'window_gone',
		'unknown_command',
	])(
		'reports a definitive visual refusal (%s) without disclosing details or retrying',
		async (code) => {
			const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
			onTestFinished(() => clock.mockRestore())
			const visual = {
				imageWidth: 1200,
				imageHeight: 800,
				windowId: '501',
				pid: 7,
				x: 303,
				y: 205,
				label: 'Target',
				expiresAt: 4000,
				onPosted: vi.fn(),
				onRefused: vi.fn(() => {
					if (code === 'bad_request') return Promise.reject(new Error('async observer'))
					throw new Error('observer')
				}),
			}
			const { surface, helper, shot, onPointer } = await captured(
				{ press_visual_point: () => ({ ok: false, code, message: 'private details' }) },
				true,
				{ ...supported, token: '12345678-1234-1234-1234-123456789abc' },
				() => visual,
			)
			expect(await surface.executeWindow(shot.captureId, left)).toMatchObject({
				delivery: 'not_delivered',
				retrySafety: 'safe',
			})
			expect(visual.onRefused).toHaveBeenCalledExactlyOnceWith()
			expect(visual.onPosted).not.toHaveBeenCalled()
			expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', x: 151.5, y: 102.5 })
			expect(helper.asked.filter((r) => r.cmd === 'press_visual_point')).toHaveLength(1)
		},
	)
	it.each([300, 302])(
		'takes a point only at the center of its coarse image pixel without an exact press (%s)',
		async (x) => {
			const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
			onTestFinished(() => clock.mockRestore())
			// The window is 1200 pixels wide and the tool image 240, so one image pixel covers five.
			const { surface, helper, shot } = await captured(
				{ press_visual_point: () => ({ done: true, hwnd: 501, observation: 'changed' }) },
				true,
				{ ...supported, token: '12345678-1234-1234-1234-123456789abc' },
				() => ({
					imageWidth: 240,
					imageHeight: 800,
					windowId: '501',
					pid: 7,
					x,
					y: 205,
					label: 'Target',
					expiresAt: 4000,
				}),
			)
			await surface.executeWindow(shot.captureId, { ...left, at: { x: 202, y: 105 } })
			expect(helper.asked.filter((r) => r.cmd === 'press_visual_point')).toHaveLength(
				x === 302 ? 1 : 0,
			)
		},
	)

	describe('one exact click at a live point', () => {
		async function named(
			press: Handler = () => ({ done: true, hwnd: 501 }),
			change: Partial<LiveVisualTarget> = {},
			more: Record<string, Handler> = {},
		) {
			const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
			onTestFinished(() => clock.mockRestore())
			const target: LiveVisualTarget = {
				pointMode: true,
				imageWidth: 600,
				imageHeight: 400,
				windowId: '501',
				pid: 7,
				x: 301,
				y: 205,
				label: 'Target',
				expiresAt: 4000,
				onPosted: vi.fn(),
				onRefused: vi.fn(),
				claim: vi.fn(() => true),
				...change,
			}
			let offered: LiveVisualTarget | undefined = target
			const ctx = await captured({ press_point: press, ...more }, true, undefined, () => offered)
			const before = ctx.helper.asked.length
			const bound = await ctx.surface.bindWindow('501')
			return {
				...ctx,
				target,
				bound,
				clock,
				since: () => ctx.helper.asked.slice(before),
				withdraw: () => {
					offered = undefined
				},
			}
		}

		it('names the window and sends the click without a single picture', async () => {
			const f = await named()
			expect(f.bound).not.toHaveProperty('data')
			expect(f.bound.width).toBe(f.bound.window.bounds.width)
			// An extra field on the action carries no authority.
			const action = { ...left, named: true }
			expect(await f.surface.executeWindow(f.bound.captureId, action)).toEqual({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
			})
			const sent = f.since().filter((r) => r.cmd === 'press_point')
			expect(sent).toHaveLength(1)
			expect(sent[0]).toMatchObject({ hwnd: 501, pid: 7, x: 150.5, y: 102.5, label: 'Target' })
			expect(sent[0]).not.toHaveProperty('named')
			expect(f.since().some((r) => /capture|visual/.test(String(r.cmd)))).toBe(false)
			expect(f.target.claim).toHaveBeenCalledOnce()
			expect(f.target.onPosted).toHaveBeenCalledExactlyOnceWith('sent')
			expect(f.target.onRefused).not.toHaveBeenCalled()
			expect(f.onPointer).toHaveBeenLastCalledWith({ kind: 'control', x: 150.5, y: 102.5 })
		})

		it('passes on that an approval outlived its picture', async () => {
			const f = await named(undefined, { named: true })
			await f.surface.executeWindow(f.bound.captureId, left)
			expect(f.since().find((r) => r.cmd === 'press_point')).toMatchObject({ named: true })
		})

		it('needs neither focus nor the same title', async () => {
			const f = await named()
			const list = f.surface.listWindows.bind(f.surface)
			vi.spyOn(f.surface, 'listWindows').mockImplementation(async () =>
				(await list()).map((w) =>
					w.id === '501' ? { ...w, focused: false, title: `(1) ${w.title}` } : w,
				),
			)
			await f.surface.executeWindow(f.bound.captureId, left)
			expect(f.since().filter((r) => r.cmd === 'press_point')).toHaveLength(1)
		})

		it('sends nothing once the session no longer lets the click go out', async () => {
			const f = await named(undefined, { claim: () => false })
			expect(await f.surface.executeWindow(f.bound.captureId, left)).toMatchObject({
				delivery: 'not_delivered',
				retrySafety: 'safe',
			})
			expect(f.target.onRefused).toHaveBeenCalledExactlyOnceWith('frame')
			expect(f.since().some((r) => r.cmd === 'press_point')).toBe(false)
		})

		it.each([
			['another window', { windowId: '502' }],
			['another process', { pid: 8 }],
			['a point outside the window', { x: 100_000 }],
			['an expired picture', { expiresAt: 1000 }],
			['a far expiry', { expiresAt: 6001 }],
			['an empty name', { label: ' ' }],
			['a name with control characters', { label: 'a\nb' }],
		])('refuses %s before it asks to send', async (_, change) => {
			const f = await named(undefined, change)
			expect(await f.surface.executeWindow(f.bound.captureId, left)).toMatchObject({
				delivery: 'not_delivered',
			})
			expect(f.target.claim).not.toHaveBeenCalled()
			expect(f.since().some((r) => r.cmd === 'press_point')).toBe(false)
		})

		it.each([
			['visual_owner', 'owner'],
			['visual_input', 'input'],
			['visual_label', 'label'],
			['window_gone', undefined],
		] as const)('reports a refusal of the helper as not sent (%s)', async (code, cause) => {
			const f = await named(() => ({ ok: false, code }))
			expect(await f.surface.executeWindow(f.bound.captureId, left)).toMatchObject({
				delivery: 'not_delivered',
				retrySafety: 'safe',
			})
			expect(f.target.onRefused).toHaveBeenCalledExactlyOnceWith(...(cause ? [cause] : []))
			expect(f.target.onPosted).not.toHaveBeenCalled()
		})

		it('does not send a claimed click again once the person is done', async () => {
			let asked = 0
			const f = await named(
				() => (asked++ ? { done: true, hwnd: 501 } : { ok: false, code: 'visual_input' }),
				{},
				{ live_person: () => ({ acting: false, escaped: false }) },
			)
			expect(await f.surface.executeWindow(f.bound.captureId, left)).toMatchObject({
				delivery: 'not_delivered',
				retrySafety: 'safe',
			})
			expect(f.since().filter((r) => r.cmd === 'press_point')).toHaveLength(1)
			expect(f.target.claim).toHaveBeenCalledOnce()
			expect(f.target.onPosted).not.toHaveBeenCalled()
			expect(f.target.onRefused).toHaveBeenCalledExactlyOnceWith('input')
		})

		it.each([
			['a lost helper', () => ({ ok: false, code: 'helper_exited' })],
			['a reply for another window', () => ({ done: true, hwnd: 502 })],
			['a malformed reply', () => ({ hwnd: 501 })],
		])('stays uncertain and never sends again after %s', async (_, press) => {
			const f = await named(press)
			expect(await f.surface.executeWindow(f.bound.captureId, left)).toMatchObject({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail: expect.stringContaining('uncertain'),
			})
			expect(f.target.onPosted).not.toHaveBeenCalled()
			expect(f.target.onRefused).not.toHaveBeenCalled()
			expect(f.onPointer).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'control' }))
			expect(f.since().filter((r) => r.cmd === 'press_point')).toHaveLength(1)
		})

		it('gives a window without a picture no other use', async () => {
			const f = await named()
			f.withdraw()
			for (const action of [
				left,
				{ type: 'type_text', text: 'x', delivery_mode: 'foreground' },
				{ type: 'scroll', at: { x: 1, y: 1 }, direction: 'down', amount: 1 },
			] as const)
				expect(await f.surface.executeWindow(f.bound.captureId, action)).toMatchObject({
					delivery: 'not_delivered',
					retrySafety: 'safe',
				})
			expect(f.since().map((r) => r.cmd)).not.toEqual(
				expect.arrayContaining([expect.stringMatching(/press|click|type|scroll/)]),
			)
		})
	})
	it.each(['moved', 'other process', 'closed'])(
		'names a refusal before the press instead of an uncertain one (%s)',
		async (reason) => {
			const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
			onTestFinished(() => clock.mockRestore())
			const onRefused = vi.fn()
			const { surface, helper, shot } = await captured(
				{},
				true,
				{ ...supported, token: '12345678-1234-1234-1234-123456789abc' },
				() => ({
					pointMode: true as const,
					onRefused,
					imageWidth: 1200,
					imageHeight: 800,
					windowId: '501',
					pid: 7,
					x: 303,
					y: 205,
					label: 'Target',
					expiresAt: 4000,
				}),
			)
			const list = surface.listWindows.bind(surface)
			vi.spyOn(surface, 'listWindows').mockImplementation(async () =>
				(await list()).flatMap((w) =>
					w.id !== '501'
						? [w]
						: reason === 'closed'
							? []
							: [
									reason === 'moved'
										? { ...w, bounds: { ...w.bounds, x: w.bounds.x + 4 } }
										: { ...w, pid: 8 },
								],
				),
			)
			await surface.executeWindow(shot.captureId, left).catch(() => undefined)
			expect(onRefused).toHaveBeenCalledExactlyOnceWith('owner')
			expect(helper.asked.some((r) => r.cmd === 'press_visual_point')).toBe(false)
		},
	)
	it.each([
		['visual_frame', 'frame'],
		['visual_owner', 'owner'],
		['visual_input', 'input'],
		['visual_surface', 'surface'],
		['visual_label', 'label'],
		['visual_patch', 'patch'],
		['visual_event', 'event'],
		['visual_other', undefined],
		['constructor', undefined],
		['pointer_delivery_unknown', undefined],
	] as const)('maps only allowlisted visual refusals (%s)', async (code, cause) => {
		const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
		onTestFinished(() => clock.mockRestore())
		const onRefused = vi.fn()
		const { surface, helper, shot } = await captured(
			{ press_visual_point: () => ({ ok: false, code }) },
			true,
			{ ...supported, token: '12345678-1234-1234-1234-123456789abc' },
			() => ({
				onRefused,
				imageWidth: 1200,
				imageHeight: 800,
				windowId: '501',
				pid: 7,
				x: 303,
				y: 205,
				label: 'Target',
				expiresAt: 4000,
			}),
		)
		expect(await surface.executeWindow(shot.captureId, left)).toMatchObject({
			delivery: cause ? 'not_delivered' : 'delivered_unverified',
			retrySafety: cause ? 'safe' : 'unsafe',
		})
		if (cause) expect(onRefused).toHaveBeenCalledExactlyOnceWith(cause)
		else expect(onRefused).not.toHaveBeenCalled()
		expect(helper.asked.filter((r) => r.cmd === 'press_visual_point')).toHaveLength(1)
	})
	it.each([
		'no revision',
		'no token',
		'window',
		'pid',
		'point',
		'expired',
		'too far',
		'label',
		'right',
		'double',
		'unsupported',
	])('refuses a visual press on %s without another route', async (reason) => {
		vi.spyOn(Date, 'now').mockReturnValue(1000)
		const visual = {
			onRefused: vi.fn(),
			imageWidth: 1200,
			imageHeight: 800,
			windowId: reason === 'window' ? '502' : '501',
			pid: reason === 'pid' ? 8 : 7,
			x: reason === 'point' ? 310 : 303,
			y: 205,
			label: reason === 'label' ? '' : 'Target',
			expiresAt: reason === 'expired' ? 1000 : reason === 'too far' ? 6001 : 4000,
		}
		const pointPress =
			reason === 'no revision'
				? undefined
				: {
						version: 1,
						revision: 4,
						...(reason === 'no token' ? {} : { token: '12345678-1234-1234-1234-123456789abc' }),
					}
		const { surface, helper, shot } = await captured(
			{ press_visual_point: () => ({ ok: false, code: 'unknown_command' }) },
			true,
			pointPress,
			() => visual,
		)
		const action =
			reason === 'right'
				? { ...left, button: 'right' as const }
				: reason === 'double'
					? { ...left, count: 2 as const }
					: left
		expect(await surface.executeWindow(shot.captureId, action)).toMatchObject({
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		expect(
			helper.asked.some((r) =>
				['press_at_point', 'click', 'click_foreground_window', 'snapshot'].includes(String(r.cmd)),
			),
		).toBe(false)
		expect(helper.asked.filter((r) => r.cmd === 'press_visual_point')).toHaveLength(
			reason === 'unsupported' ? 1 : 0,
		)
		// An unsupported gesture never enters the single-press path.
		expect(visual.onRefused).toHaveBeenCalledTimes(
			reason === 'right' || reason === 'double' ? 0 : 1,
		)
		vi.restoreAllMocks()
	})
	const otherRoutes = [
		'snapshot',
		'act',
		'invoke_visible',
		'click',
		'click_foreground_window',
		'focus',
	]

	it.each(['regular', 'sampled'])(
		'uses only the native point hit on a %s live frame',
		async (kind) => {
			const { surface, helper, shot, onPointer } = await captured(
				{
					sample_focused_window: () => ({
						png: Buffer.from('png').toString('base64'),
						width: 1200,
						height: 800,
						pointPress: { version: 1, revision: 97 },
					}),
					press_at_point: () => ({ done: true, hwnd: 501 }),
				},
				true,
				supported,
			)
			const publish =
				kind === 'sampled' ? await surface.sampleFocusedWindow(shot.window) : undefined
			if (kind === 'sampled') expect(publish).toBeDefined()
			const frame = publish?.() ?? shot
			const first = helper.asked.length
			const result = await surface.executeWindow(frame.captureId, left)
			expect(
				helper.asked.find((r) => r.cmd === (publish ? 'sample_focused_window' : 'capture_window'))
					?.pointPress,
			).toBe(1)
			expect(helper.asked.slice(first).some((r) => otherRoutes.includes(String(r.cmd)))).toBe(false)
			expect(helper.asked.filter((r) => r.cmd === 'press_at_point')).toEqual([
				expect.objectContaining({
					version: 1,
					hwnd: 501,
					pid: 7,
					title: 'Untitled',
					app: 'TextEdit',
					bounds: { x: 100, y: 100, width: 1200, height: 800 },
					scale: 2,
					x: 151.5,
					y: 102.5,
					revision: publish ? 97 : 0,
				}),
			])
			expect(result).toEqual({ delivery: 'delivered_unverified', retrySafety: 'unsafe' })
			expect(onPointer.mock.calls).toEqual([
				[{ kind: 'move', x: 151.5, y: 102.5 }],
				[{ kind: 'control', x: 151.5, y: 102.5 }],
			])
			await expect(surface.executeWindow(frame.captureId, left)).rejects.toThrow(/out of date/)
		},
	)

	it.each([
		['pointer_target_unverified', true],
		['unknown_command', true],
		['pointer_delivery_unknown', false],
		['op_timeout', false],
		['helper_exited', false],
		['wrong receipt', false],
	] as const)('never replays a point press or flashes success on %s', async (code, refused) => {
		const { surface, helper, shot, onPointer } = await captured(
			{
				press_at_point: () =>
					code === 'wrong receipt' ? { done: true, hwnd: 502 } : { ok: false, code },
			},
			true,
			supported,
		)
		const result = await surface.executeWindow(shot.captureId, left)
		expect(result?.delivery).toBe(refused ? 'not_delivered' : 'delivered_unverified')
		expect(result?.retrySafety).toBe(refused ? 'safe' : 'unsafe')
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'move', x: 151.5, y: 102.5 })
		expect(helper.asked.filter((r) => r.cmd === 'press_at_point')).toHaveLength(1)
		expect(helper.asked.some((r) => otherRoutes.includes(String(r.cmd)))).toBe(false)
		await expect(surface.executeWindow(shot.captureId, left)).rejects.toThrow(/out of date/)
	})

	it.each([
		null,
		{ version: 2, revision: 0 },
		{ version: 1, revision: -1 },
		{ version: 1, revision: '7' },
	])('rejects malformed native capture metadata %# without downgrading', async (value) => {
		await expect(captured({}, true, value)).rejects.toMatchObject({ code: 'bad_reply' })
	})

	it('does not enable the live press for a classic capture', async () => {
		const liveVisualTarget = vi.fn(() => undefined)
		const { surface, helper, shot } = await captured({}, false, undefined, liveVisualTarget)
		await surface.executeWindow(shot.captureId, left)
		expect(liveVisualTarget).not.toHaveBeenCalled()
		expect(helper.asked.find((r) => r.cmd === 'capture_window')).not.toHaveProperty('pointPress')
		expect(helper.asked.filter((r) => r.cmd === 'click')).toHaveLength(1)
		expect(helper.asked.some((r) => r.cmd === 'press_at_point')).toBe(false)
	})

	it.each([
		'nested',
		'sibling',
		'disabled',
		'no id',
		'duplicate id',
		'not pressable',
		'interactive child',
		'changed frame',
		'covered during focus',
		'replaced during focus',
		'timeout',
	] as const)(
		'resolves one branch for an older helper without falling back to coordinates (%s)',
		async (scenario) => {
			const outer = { rect: [240, 160, 160, 100], actions: ['invoke'] }
			let focusChecked = false
			const { surface, helper, shot } = await captured(
				{
					focus: () => {
						focusChecked = true
						return { focusedId: 501 }
					},
					windows: () => ({
						windows: WINDOWS.map((w) => {
							if (focusChecked && scenario === 'covered during focus' && w.hwnd === 502)
								return { ...w, z: -1 }
							if (focusChecked && scenario === 'replaced during focus' && w.hwnd === 501)
								return { ...w, pid: 99 }
							return w
						}),
					}),
					snapshot: () =>
						simpleTree({
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								node(1, 0, 'AXGroup', 'Row', outer),
								node(2, 1, 'AXGroup', '', { rect: [0, 0, 0, 0], offscreen: true }),
								node(3, scenario === 'sibling' ? 0 : 2, 'AXButton', 'Details', {
									rect: [260, 180, 80, 40],
									enabled: scenario !== 'disabled',
									actions: scenario === 'not pressable' ? [] : ['invoke'],
									...(scenario === 'no id' ? { fp: fp('3', { runtimeId: '' }) } : {}),
								}),
								node(
									4,
									3,
									scenario === 'interactive child' ? 'AXSlider' : 'AXStaticText',
									'Details',
									{
										rect: [285, 194, 40, 18],
										actions: scenario === 'interactive child' ? ['value'] : [],
									},
								),
								...(scenario === 'duplicate id'
									? [node(5, 0, 'AXButton', 'Other', { fp: fp('3') })]
									: []),
							],
						}),
					sample_focused_window: () => ({
						png: Buffer.from('png').toString('base64'),
						width: 1200,
						height: 800,
					}),
					act: () => (scenario === 'timeout' ? { ok: false, code: 'op_timeout' } : { done: true }),
				},
				true,
			)
			if (scenario === 'changed frame') {
				const publish = await surface.sampleFocusedWindow(shot.window)
				expect(publish).toBeDefined()
				const focus = helper.write.bind(helper)
				vi.spyOn(helper, 'write').mockImplementation((line) => {
					if (JSON.parse(line).cmd === 'focus') publish?.()
					focus(line)
				})
			}
			const result = await surface.executeWindow(shot.captureId, left)
			const attempts = helper.asked.filter((r) => r.cmd === 'act')
			const acted = scenario === 'nested' || scenario === 'timeout'
			expect(attempts).toHaveLength(acted ? 1 : 0)
			if (acted)
				expect(attempts[0]).toMatchObject({ fingerprint: { runtimeId: '7:3' }, action: 'invoke' })
			expect(result?.delivery).toBe(acted ? 'delivered_unverified' : 'not_delivered')
			expect(result?.retrySafety).toBe(acted ? 'unsafe' : 'safe')
			expect(
				helper.asked.some((r) =>
					['press_at_point', 'click', 'click_foreground_window'].includes(String(r.cmd)),
				),
			).toBe(false)
		},
	)

	it.each(['pointer_target_obscured', 'pointer_target_unverified', 'unknown_command'])(
		'blocks secondary pointer delivery and its pointer signal after %s',
		async (code) => {
			const { surface, helper, shot, onPointer } = await captured(
				code === 'unknown_command'
					? {}
					: {
							click_foreground_window: () => ({
								ok: false,
								code,
								message: 'Target point unavailable',
							}),
						},
				true,
			)
			const click = await surface.executeWindow(shot.captureId, {
				type: 'mouse_click',
				at: { x: 40, y: 60 },
				button: 'right',
			})
			expect(click).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
			expect(helper.asked.filter((r) => r.cmd === 'click_foreground_window')).toHaveLength(1)
			expect(helper.asked.some((r) => r.cmd === 'click')).toBe(false)
			expect(onPointer).not.toHaveBeenCalled()
		},
	)

	it.each([
		'ready',
		'covered',
		'focus',
		'wrong process',
		'truncated',
		'ambiguous',
		'blank',
		'refused',
	] as const)(
		'uses only a virtual control press at the requested foreground pixel (%s)',
		async (scenario) => {
			const control = (index: number) =>
				node(index, 0, 'AXButton', 'OK', {
					rect: [260, 180, 80, 40],
					actions: ['invoke'],
				})
			const { surface, helper, shot, onPointer } = await captured(
				{
					windows: () => ({
						windows:
							scenario === 'covered'
								? [
										{ ...WINDOWS[1], x: 0, y: 0, z: 0 },
										{ ...WINDOWS[0], z: 1 },
									]
								: WINDOWS,
					}),
					focus: () => ({ focusedId: scenario === 'focus' ? null : 501 }),
					snapshot: () =>
						simpleTree({
							pid: scenario === 'wrong process' ? 42 : 7,
							truncated: scenario === 'truncated',
							nodes: [
								node(0, -1, 'AXWindow', 'Untitled'),
								...(scenario === 'blank' ? [] : [control(1)]),
								...(scenario === 'ambiguous' ? [control(2)] : []),
							],
						}),
					act: () => ({
						done: scenario !== 'refused',
						controlPoint: { hwnd: 501, x: 150, y: 100 },
					}),
				},
				true,
			)
			const result = await surface.executeWindow(shot.captureId, {
				type: 'mouse_click',
				at: { x: 200, y: 100 },
				button: 'left',
			})
			expect(
				helper.asked.some((r) => r.cmd === 'click' || r.cmd === 'click_foreground_window'),
			).toBe(false)
			const attempted = scenario === 'ready' || scenario === 'refused'
			expect(helper.asked.filter((r) => r.cmd === 'act')).toHaveLength(attempted ? 1 : 0)
			expect(result?.delivery).toBe(scenario === 'ready' ? 'delivered_unverified' : 'not_delivered')
			if (attempted) {
				expect(helper.asked).toContainEqual(
					expect.objectContaining({ cmd: 'focus', hwnd: 501, verifyOnly: true }),
				)
				expect(onPointer).toHaveBeenNthCalledWith(1, { kind: 'move', x: 150, y: 100 })
			}
			if (scenario === 'ready')
				expect(onPointer).toHaveBeenNthCalledWith(2, { kind: 'control', x: 150, y: 100 })
			expect(onPointer).toHaveBeenCalledTimes(scenario === 'ready' ? 2 : attempted ? 1 : 0)
		},
	)

	it('skips a click the helper rejects or finishes after cancellation', async () => {
		const { surface, shot, host, onPointer } = await captured()
		const click = () =>
			surface.executeWindow(shot.captureId, {
				type: 'mouse_click',
				at: { x: 40, y: 60 },
				button: 'left',
			})
		const abort = new AbortController()
		vi.spyOn(host, 'click')
			.mockRejectedValueOnce(new Error('closed window'))
			.mockImplementationOnce(async () => abort.abort())
		await expect(click()).rejects.toThrow('closed window')
		await inCallScope(abort.signal, click)
		expect(onPointer).not.toHaveBeenCalled()
	})

	it('refuses an old capture and a window that changed size', async () => {
		const { surface, shot, helper, onPointer } = await captured()
		await expect(
			surface.executeWindow('mac-501-999', { type: 'type_text', text: 'x' }),
		).rejects.toThrow(/out of date/)
		// The window has moved since the capture.
		;(WINDOWS[0] as { width: number }).width = 900
		try {
			await expect(
				surface.executeWindow(shot.captureId, {
					type: 'mouse_click',
					at: { x: 6, y: 9 },
					button: 'left',
				}),
			).rejects.toThrow(/moved or changed size/)
			expect(onPointer).not.toHaveBeenCalled()
			await expect(
				surface.executeWindow(shot.captureId, { type: 'type_text', text: 'x' }),
			).rejects.toThrow(/moved or changed size/)
		} finally {
			;(WINDOWS[0] as { width: number }).width = 1200
		}
		expect(helper.asked.some((r) => r.cmd === 'type')).toBe(false)
	})

	it('waits for the window to settle from the marker taken before the input', async () => {
		const { surface, helper, shot } = await captured()
		const ctx = setup({})
		void ctx
		await surface.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'x',
		})
		const seqs = helper.asked.filter((r) => r.cmd === 'seq')
		expect(seqs.length).toBeGreaterThan(0)
	})

	const inputs = [
		['a click', 'click', { type: 'mouse_click', at: { x: 200, y: 100 }, button: 'left' }],
		[
			'a drag',
			'click',
			{ type: 'mouse_drag', from: { x: 200, y: 100 }, to: { x: 500, y: 350 }, button: 'left' },
		],
		['a key', 'key', { type: 'key', keys: 'Return' }],
		['text', 'type', { type: 'type_text', text: 'Hello' }],
	] as const
	const refusing = (cmd: string, code: string) => ({
		[cmd]: () => {
			throw Object.assign(new Error('The helper says why.'), { code })
		},
	})

	it.each(
		inputs.flatMap(([name, cmd, action]) =>
			['timeout', 'helper_exited', 'op_timeout'].map((code) => [name, code, cmd, action] as const),
		),
	)('says %s may have been sent when its answer is lost (%s)', async (_, code, cmd, action) => {
		const { surface, helper, shot } = await captured(refusing(cmd, code))
		expect(await surface.executeWindow(shot.captureId, action)).toEqual({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: 'The input may have been sent; look at the window before repeating it.',
			interrupted: true,
		})
		// Asked for once, and never again.
		expect(helper.asked.filter((r) => r.cmd === cmd)).toHaveLength(1)
	})

	it.each(inputs.filter(([, cmd]) => cmd !== 'key'))(
		'tells %s refused for a password field as not sent',
		async (_, cmd, action) => {
			const { surface, helper, shot } = await captured(
				refusing(cmd, cmd === 'type' ? 'input_not_sent' : 'password_field'),
			)
			expect(await surface.executeWindow(shot.captureId, action)).toEqual({
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: 'The helper says why.',
			})
			expect(helper.asked.filter((r) => r.cmd === cmd)).toHaveLength(1)
		},
	)

	it.each(inputs.filter(([, cmd]) => cmd !== 'key'))(
		'ends what was planned when %s went out only partway',
		async (_, cmd, action) => {
			const { surface, shot } = await captured(refusing(cmd, 'input_partial'))
			expect(await surface.executeWindow(shot.captureId, action)).toEqual({
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail: 'The helper says why.',
				interrupted: true,
			})
		},
	)

	it('says how much went out when another app took the keyboard during the text', async () => {
		const { surface, helper, shot } = await captured({
			type: () => ({ done: false, stopped: 'partway', cause: 'target', typed: 3, total: 11 }),
		})
		const result = await surface.executeWindow(shot.captureId, {
			type: 'type_text',
			text: 'Hello there',
		})
		expect(result).toMatchObject({
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			interrupted: true,
		})
		expect(result?.detail).toContain('3 of 11 characters went out.')
		expect(helper.asked.filter((r) => r.cmd === 'type')).toHaveLength(1)
	})

	it('types nothing further when another app had the keyboard before the first character', async () => {
		const { surface, helper, shot } = await captured({
			type: () => ({ done: false, stopped: 'before', cause: 'target' }),
		})
		expect(
			await surface.executeWindow(shot.captureId, { type: 'type_text', text: 'Hello' }),
		).toMatchObject({ delivery: 'not_delivered', retrySafety: 'safe' })
		expect(helper.asked.filter((r) => r.cmd === 'type')).toHaveLength(1)
	})
})

function isOpenssl(command: string | undefined): boolean {
	return command !== undefined && basename(command) === 'openssl'
}

/** Stand-ins for swiftc, openssl, security and codesign that leave what the real ones leave. */
function toolbox(
	options: { failIdentity?: boolean; openssl3?: boolean; unlockFails?: () => boolean } = {},
) {
	const calls: string[][] = []
	const run = (async (command: string, args: readonly string[]) => {
		calls.push([command, ...args])
		const ok = (stdout = '') => ({
			exitCode: 0,
			stdout: Buffer.from(stdout),
			stderr: '',
			timedOut: false,
			signal: null,
		})
		if (command === 'swiftc') {
			const out = args[args.indexOf('-o') + 1] as string
			mkdirSync(dirname(out), { recursive: true })
			writeFileSync(out, 'binary')
		}
		if (isOpenssl(command) && args[0] === 'req') {
			if (options.failIdentity)
				return { ...ok(), exitCode: 1, stderr: 'openssl: cannot make a key' }
			writeFileSync(args[args.indexOf('-keyout') + 1] as string, 'KEY')
			writeFileSync(args[args.indexOf('-out') + 1] as string, 'CERT')
		}
		if (isOpenssl(command) && args[0] === 'pkcs12')
			writeFileSync(args[args.indexOf('-out') + 1] as string, 'P12')
		if (isOpenssl(command) && args[0] === 'x509')
			return ok(
				`SHA1 Fingerprint=${'2DE953B1FAC53DB03456E6D4BC358CF84713CDA4'.match(/../g)?.join(':')}\n`,
			)
		if (isOpenssl(command) && args[0] === 'version')
			return ok(options.openssl3 ? 'OpenSSL 3.2.1 30 Jan 2024\n' : 'LibreSSL 3.3.6\n')
		if (command === 'security' && args[0] === 'find-identity')
			return existsSync(args.at(-1) as string)
				? ok('  1) 2DE953B1FAC53DB03456E6D4BC358CF84713CDA4 "Namzu Computer Use Local Signing"\n')
				: { ...ok(), exitCode: 1, stderr: 'no such keychain' }
		if (command === 'security' && args[0] === 'unlock-keychain' && options.unlockFails?.())
			return { ...ok(), exitCode: 1, stderr: 'bad password' }
		if (command === 'security' && args[0] === 'create-keychain')
			writeFileSync(args.at(-1) as string, 'KEYCHAIN')
		if (command === 'security' && args[0] === 'list-keychains' && args.length === 3)
			return ok('    "/Users/x/Library/Keychains/login.keychain-db"\n')
		return ok()
	}) as never
	return { calls, run }
}

describe('the helper build', () => {
	it('requests a new process for a disconnected build instead of reopening an older helper', async () => {
		const paths = macHelperPaths({ NAMZU_HOME: '/example' }, 'test1234')
		const { calls, run } = toolbox()
		await macHelper.launchMacHelper(paths, {}, run)
		expect(calls).toEqual([
			[
				'open',
				'-g',
				'-n',
				'-a',
				paths.bundle,
				'--args',
				'--socket',
				paths.socket,
				'--build',
				paths.hash,
			],
		])
	})

	it('keys the helper by a digest of its source and keeps the socket path short', () => {
		const a = macHelperSourceHash('one')
		expect(a).toHaveLength(16)
		expect(macHelperSourceHash('two')).not.toBe(a)
		const short = macHelperPaths({ NAMZU_HOME: '/h' }, a)
		expect(short.socket).toBe(`/h/computer-use/macos/h-${a.slice(0, 8)}.sock`)
		expect(short.bundle).toBe('/h/computer-use/macos/Namzu Computer Use.app')
		expect(macHelperPaths({ NAMZU_HOME: '/h' }, 'other').bundle).toBe(short.bundle)
		const long = macHelperPaths({ NAMZU_HOME: `/${'x'.repeat(120)}` }, a)
		expect(Buffer.byteLength(long.socket)).toBeLessThan(100)
	})

	it('writes an agent-style bundle: no Dock icon, its own identifier', () => {
		const plist = macHelper.macHelperInfoPlist('abc')
		expect(plist).toContain(`<string>${MAC_HELPER_BUNDLE_ID}</string>`)
		expect(plist).toContain('<key>LSUIElement</key><true/>')
		expect(plist).toContain('<key>CFBundleIconFile</key><string>ComputerUse.icns</string>')
	})

	it('leaves an authorized pre-icon bundle untouched when the Swift source is unchanged', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		onTestFinished(() => rmSync(home, { recursive: true, force: true }))
		const env = { NAMZU_HOME: home }
		const sourcePath = join(home, 'main.swift')
		writeFileSync(sourcePath, 'one')
		// Digest of the pre-artwork plist and this exact fixture source.
		const paths = macHelperPaths(env, '0b92b6162adb738c')
		mkdirSync(dirname(paths.executable), { recursive: true })
		writeFileSync(paths.executable, 'existing signed program')
		writeFileSync(paths.state, JSON.stringify({ hash: paths.hash, signing: 'identity' }))
		const run = vi.fn()
		expect(await ensureMacHelper({ env, sourcePath, run })).toEqual(paths)
		expect(run).not.toHaveBeenCalled()
		expect(readFileSync(paths.executable, 'utf8')).toBe('existing signed program')
		expect(existsSync(join(paths.bundle, 'Contents', 'Resources'))).toBe(false)
		writeFileSync(sourcePath, 'changed')
		const notice = vi.fn()
		expect(await ensureMacHelper({ env, sourcePath, run, onNotice: notice })).toEqual(paths)
		expect(notice).toHaveBeenCalledWith(expect.stringContaining('externally signed'))
		expect(run).not.toHaveBeenCalled()
		expect(readFileSync(paths.executable, 'utf8')).toBe('existing signed program')
	})

	it('ships Swift source that names every command the host sends', () => {
		const source = readFileSync(new URL('../../helper-macos/main.swift', import.meta.url), 'utf8')
		for (const cmd of [
			'permissions',
			'windows',
			'displays',
			'snapshot',
			'seq',
			'wait_change',
			'identity',
			'resolve',
			'act',
			'invoke_visible',
			'press_at_point',
			'focus',
			'scroll',
			'click',
			'type',
			'key',
			'capture_window',
			'selfcheck',
		])
			expect(source).toContain(`case "${cmd}"`)
		expect(source).toContain('AXUIElementCopyMultipleAttributeValues')
		expect(source).toContain('AXManualAccessibility')
		expect(source).toContain('getpeereid')
	})

	it('ships Swift source that reads live keys and clicks from the system, not from tables', () => {
		const source = readFileSync(new URL('../../helper-macos/main.swift', import.meta.url), 'utf8')
		// Characters come from the selected keyboard layout, rebuilt when it changes.
		for (const name of [
			'TISCopyCurrentKeyboardLayoutInputSource',
			'kTISPropertyUnicodeKeyLayoutData',
			'LMGetKbdType',
			'UCKeyTranslate',
			'kUCKeyTranslateNoDeadKeysMask',
			'"key_unavailable"',
		])
			expect(source).toContain(name)
		// A double-click follows the person's own setting, on both events of the click.
		expect(source).toContain('NSEvent.doubleClickInterval')
		expect(source).toContain('.mouseEventClickState')
		expect(source).toContain('.otherMouseDown')
		expect(source).toContain('.rightMouseDown')
		// A modifier on its own is a flags-changed pair; a secure field has a cause of its own.
		expect(source).toContain('.flagsChanged')
		expect(source).toContain('"visual_secure"')
		expect(source).toContain('testLiveInputParts()')
	})

	it('says plainly what to install when there is no compiler', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		await expect(
			ensureMacHelper({
				env: { NAMZU_HOME: home },
				hasTool: async () => false,
			}),
		).rejects.toMatchObject({
			code: 'no_compiler',
			message: expect.stringContaining('xcode-select --install'),
		})
	})

	it('compiles and signs once, then reuses the build', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const calls: string[][] = []
		const icon = readFileSync(new URL('../../helper-macos/ComputerUse.icns', import.meta.url))
		expect(icon.toString('ascii', 0, 4)).toBe('icns')
		expect(icon.readUInt32BE(4)).toBe(icon.length)
		let staged = ''
		const run = (async (command: string, args: readonly string[]) => {
			calls.push([command, ...args])
			if (command === 'codesign') {
				const contents = join(args.at(-1) ?? '', 'Contents')
				expect(readFileSync(join(contents, 'Info.plist'), 'utf8')).toContain(
					'<key>CFBundleIconFile</key><string>ComputerUse.icns</string>',
				)
				expect(readFileSync(join(contents, 'Resources', 'ComputerUse.icns')).equals(icon)).toBe(
					true,
				)
			}
			if (command === 'swiftc') {
				staged = args[args.indexOf('-o') - 1] ?? ''
				expect(readFileSync(staged, 'utf8')).toBe(
					readFileSync(macHelper.macHelperSourcePath(), 'utf8'),
				)
				const out = args[args.indexOf('-o') + 1] as string
				mkdirSync(dirname(out), { recursive: true })
				writeFileSync(out, 'binary')
			}
			return {
				exitCode: 0,
				stdout: Buffer.alloc(0),
				stderr: '',
				timedOut: false,
				signal: null,
			}
		}) as never
		const notices: string[] = []
		const env = { NAMZU_HOME: home, SOME_API_KEY: 'secret' }
		const first = await ensureMacHelper({
			env,
			run,
			hasTool: async () => true,
			onNotice: (n) => notices.push(n),
		})
		expect(existsSync(first.executable)).toBe(true)
		expect(dirname(staged)).toContain(join(first.root, 'build-'))
		expect(existsSync(staged)).toBe(false)
		// The stand-in tools leave no certificate behind, so the identity is not made and the build is ad hoc.
		expect(calls.slice(0, 3).map(([command]) => basename(command ?? ''))).toEqual([
			'xcode-select',
			'swiftc',
			'openssl',
		])
		expect(calls.at(-1)).toEqual(
			expect.arrayContaining(['--sign', '-', '--identifier', MAC_HELPER_BUNDLE_ID]),
		)
		expect(notices).toHaveLength(2)
		expect(notices[1]).toContain('ad hoc')
		const bundle = calls[1]?.[calls[1].indexOf('-o') + 1] ?? ''
		expect(bundle).toContain('NamzuComputerUse')
		expect(existsSync(join(first.bundle, 'Contents', 'Info.plist'))).toBe(true)
		expect(
			readFileSync(join(first.bundle, 'Contents', 'Resources', 'ComputerUse.icns')).equals(icon),
		).toBe(true)
		const count = calls.length
		await ensureMacHelper({ env, run, hasTool: async () => true })
		expect(calls).toHaveLength(count)
	})

	it('says the tools are missing when swiftc is only the shim', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const shim = (async (cmd: string) => ({
			exitCode: cmd === 'xcode-select' ? 2 : 0,
			stdout: Buffer.alloc(0),
			stderr: 'xcode-select: note: no developer tools were found',
			timedOut: false,
			signal: null,
		})) as never
		await expect(
			ensureMacHelper({
				env: { NAMZU_HOME: home },
				run: shim,
				hasTool: async () => true,
			}),
		).rejects.toMatchObject({
			code: 'no_compiler',
			message: expect.stringContaining('xcode-select --install'),
		})
		const compileShim = (async (cmd: string) => ({
			exitCode: cmd === 'swiftc' ? 1 : 0,
			stdout: Buffer.alloc(0),
			stderr: cmd === 'swiftc' ? 'xcode-select: error: no developer tools' : '',
			timedOut: false,
			signal: null,
		})) as never
		await expect(
			ensureMacHelper({
				env: { NAMZU_HOME: home },
				run: compileShim,
				hasTool: async () => true,
			}),
		).rejects.toMatchObject({ code: 'no_compiler' })
	})

	it('reports a compile failure with the compiler’s words', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const run = (async (cmd: string) => ({
			exitCode: cmd === 'swiftc' ? 1 : 0,
			stdout: Buffer.alloc(0),
			stderr: 'main.swift:1: error: boom',
			timedOut: false,
			signal: null,
		})) as never
		await expect(
			ensureMacHelper({
				env: { NAMZU_HOME: home },
				run,
				hasTool: async () => true,
			}),
		).rejects.toMatchObject({
			code: 'build_failed',
			message: expect.stringContaining('boom'),
		})
	})
})

describe('the helper build, signed with a local identity', () => {
	const sourcePath = join(
		dirname(new URL(import.meta.url).pathname),
		'..',
		'..',
		'helper-macos',
		'main.swift',
	)

	it.each([
		{ platform: 'linux', openssl: 'openssl' },
		{ platform: 'darwin', openssl: '/usr/bin/openssl' },
	])('makes and reuses a signing identity on $platform', async ({ platform, openssl }) => {
		const actualPlatform = process.platform
		Object.defineProperty(process, 'platform', { value: platform })
		onTestFinished(() => {
			Object.defineProperty(process, 'platform', { value: actualPlatform })
		})
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const { calls, run } = toolbox()
		const notices: string[] = []
		const env = { NAMZU_HOME: home }
		const first = await ensureMacHelper({
			env,
			run,
			hasTool: async () => true,
			onNotice: (n) => notices.push(n),
		})
		expect(calls.find((c) => c[1] === 'req')?.[0]).toBe(openssl)
		expect(notices).toHaveLength(1)
		expect(first.bundle).toBe(join(home, 'computer-use', 'macos', 'Namzu Computer Use.app'))
		const sign = calls.find((c) => c[0] === 'codesign') ?? []
		expect(sign).toEqual(
			expect.arrayContaining([
				'--keychain',
				join(first.signing, 'namzu-signing.keychain-db'),
				'--sign',
				'2DE953B1FAC53DB03456E6D4BC358CF84713CDA4',
				'--identifier',
				MAC_HELPER_BUNDLE_ID,
			]),
		)
		expect(sign).not.toContain('-')
		// Never the login keychain, and the search list is put back as it was.
		expect(calls.flat().some((a) => a.includes('login.keychain'))).toBe(true)
		const create = calls.find((c) => c[1] === 'create-keychain') ?? []
		expect(create.at(-1)).toContain('signing-make-')
		expect(
			calls.some(
				(c) => c[0] === 'security' && c[1] === 'import' && c.includes('/usr/bin/codesign'),
			),
		).toBe(true)
		expect(calls.some((c) => c[1] === 'set-key-partition-list')).toBe(true)
		// The loose private key is gone; the password sits next to the keychain, owner only.
		expect(existsSync(join(first.signing, 'key.pem'))).toBe(false)
		expect(existsSync(join(first.signing, 'namzu-signing.keychain-db'))).toBe(true)
		expect(statSync(join(first.signing, 'kc.pw')).mode & 0o777).toBe(0o600)
		expect(JSON.parse(readFileSync(first.state, 'utf8'))).toMatchObject({ signing: 'identity' })
		const count = calls.length
		await ensureMacHelper({ env, run, hasTool: async () => true })
		expect(calls).toHaveLength(count)
		// A new build, from other source, reuses the identity and replaces the app in place at the same path.
		const other = join(home, 'other.swift')
		writeFileSync(other, `${readFileSync(sourcePath, 'utf8')}\n// changed\n`)
		const second = await ensureMacHelper({ env, run, hasTool: async () => true, sourcePath: other })
		expect(second.bundle).toBe(first.bundle)
		expect(second.hash).not.toBe(first.hash)
		expect(calls.filter((c) => isOpenssl(c[0]) && c[1] === 'req')).toHaveLength(1)
		expect(calls.filter((c) => c[0] === 'codesign')).toHaveLength(2)
		expect(readFileSync(join(second.bundle, 'Contents', 'Info.plist'), 'utf8')).toContain(
			second.hash,
		)
		const aside = readdirSync(join(second.root, 'replaced'))
		expect(aside).toHaveLength(1)
		expect(
			existsSync(join(second.root, 'replaced', aside[0] as string, 'Namzu Computer Use.app')),
		).toBe(true)
	})

	it('locks the signing keychain again after the identity is made and after every signature', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const { calls, run } = toolbox()
		await ensureMacHelper({ env: { NAMZU_HOME: home }, run, hasTool: async () => true })
		const names = calls.map((c) => c[1])
		expect(calls.find((c) => c[1] === 'set-keychain-settings')).toEqual(
			expect.arrayContaining(['-t', '300', '-l']),
		)
		expect(names.lastIndexOf('lock-keychain')).toBeGreaterThan(
			calls.findIndex((c) => c[0] === 'codesign'),
		)
		expect(names.filter((n) => n === 'lock-keychain').length).toBeGreaterThanOrEqual(2)
	})

	it('sets a keychain that does not hold the identity aside and makes a new one, telling the person', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const first = toolbox()
		const env = { NAMZU_HOME: home }
		const paths = await ensureMacHelper({ env, run: first.run, hasTool: async () => true })
		rmSync(join(paths.signing, 'namzu-signing.keychain-db'))
		const other = join(home, 'other.swift')
		writeFileSync(other, `${readFileSync(sourcePath, 'utf8')}\n// changed\n`)
		const second = toolbox()
		const notices: string[] = []
		await ensureMacHelper({
			env,
			run: second.run,
			hasTool: async () => true,
			sourcePath: other,
			onNotice: (n) => notices.push(n),
		})
		expect(second.calls.filter((c) => isOpenssl(c[0]) && c[1] === 'req')).toHaveLength(1)
		expect(readdirSync(paths.root).some((n) => n.startsWith('signing.broken-'))).toBe(true)
		expect(existsSync(join(paths.signing, 'namzu-signing.keychain-db'))).toBe(true)
		expect(notices.some((n) => /remove the old "Namzu Computer Use" row/.test(n))).toBe(true)
	})

	it('asks OpenSSL 3 for the old PKCS#12 algorithms that security import reads', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const { calls, run } = toolbox({ openssl3: true })
		await ensureMacHelper({ env: { NAMZU_HOME: home }, run, hasTool: async () => true })
		const p12 = calls.find((c) => isOpenssl(c[0]) && c[1] === 'pkcs12') ?? []
		expect(p12).toEqual(expect.arrayContaining(['-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1']))
		const plain = toolbox()
		await ensureMacHelper({
			env: { NAMZU_HOME: mkdtempSync(join(tmpdir(), 'mac-home-')) },
			run: plain.run,
			hasTool: async () => true,
		})
		expect(
			plain.calls.find((c) => isOpenssl(c[0]) && c[1] === 'pkcs12')?.includes('-certpbe'),
		).toBe(false)
	})

	it('keeps the working ad-hoc app when the daily retry cannot compile, and keeps only a few old apps', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const env = { NAMZU_HOME: home }
		const failing = toolbox({ failIdentity: true })
		const paths = await ensureMacHelper({ env, run: failing.run, hasTool: async () => true })
		const state = JSON.parse(readFileSync(paths.state, 'utf8')) as object
		writeFileSync(paths.state, JSON.stringify({ ...state, retryAfter: 1 }))
		const again = await ensureMacHelper({ env, run: toolbox().run, hasTool: async () => false })
		expect(again.bundle).toBe(paths.bundle)
		expect(existsSync(paths.executable)).toBe(true)
		expect(
			(JSON.parse(readFileSync(paths.state, 'utf8')) as { retryAfter: number }).retryAfter,
		).toBeGreaterThan(Date.now())
		// Five rebuilds leave three moved-aside apps.
		for (let i = 0; i < 5; i++) {
			const src = join(home, `s${i}.swift`)
			writeFileSync(src, `${readFileSync(sourcePath, 'utf8')}\n// ${i}\n`)
			await ensureMacHelper({ env, run: toolbox().run, hasTool: async () => true, sourcePath: src })
		}
		expect(readdirSync(join(paths.root, 'replaced')).length).toBeLessThanOrEqual(3)
	})

	it('falls back to an ad-hoc signature, says so in a plain sentence, and tries the identity again later', async () => {
		const home = mkdtempSync(join(tmpdir(), 'mac-home-'))
		const { calls, run } = toolbox({ failIdentity: true })
		const notices: string[] = []
		const env = { NAMZU_HOME: home }
		const paths = await ensureMacHelper({
			env,
			run,
			hasTool: async () => true,
			onNotice: (n) => notices.push(n),
		})
		expect(notices[1]).toMatch(/signed ad hoc.*macOS 27/)
		expect(calls.filter((c) => c[0] === 'codesign')[0]).toEqual(
			expect.arrayContaining(['--sign', '-']),
		)
		expect(existsSync(join(paths.signing, 'namzu-signing.keychain-db'))).toBe(false)
		const state = JSON.parse(readFileSync(paths.state, 'utf8')) as {
			signing: string
			retryAfter: number
		}
		expect(state.signing).toBe('adhoc')
		// Reused at once; after the retry time it tries again and, still failing, stays and waits longer.
		const count = calls.length
		await ensureMacHelper({ env, run, hasTool: async () => true })
		expect(calls).toHaveLength(count)
		writeFileSync(paths.state, JSON.stringify({ ...state, retryAfter: 1 }))
		await ensureMacHelper({ env, run, hasTool: async () => true })
		expect(calls.filter((c) => isOpenssl(c[0]) && c[1] === 'req')).toHaveLength(2)
		expect(calls.filter((c) => c[0] === 'swiftc')).toHaveLength(1)
		expect(
			(JSON.parse(readFileSync(paths.state, 'utf8')) as { retryAfter: number }).retryAfter,
		).toBeGreaterThan(Date.now())
	})

	it('names the macOS 27 pane and the old row in the permission sentences, and guards every request', () => {
		const source = readFileSync(sourcePath, 'utf8')
		expect(source).toContain('Device Control and Data Access')
		expect(source).toContain('majorVersion >= 27')
		expect(source).toContain('remove it first')
		expect(source).toContain('Screen & System Audio Recording')
		// A request that cannot finish is answered, and the helper's own windows are read on the main thread.
		expect(source).toContain('op_timeout')
		expect(source).toContain('ownWindows')
		expect(source).toContain('onMain { try snapshotReply(')
	})
})

describe('the factory and the adapter', () => {
	it('is off by the environment switch and off the Mac', () => {
		expect(
			createMacA11yHost({
				env: { NAMZU_COMPUTER_USE_A11Y: 'off' },
				platform: 'darwin',
			}),
		).toBeUndefined()
		expect(createMacA11yHost({ env: {}, platform: 'linux' })).toBeUndefined()
		expect(createMacA11yHost({ env: {}, platform: 'darwin', enabled: false })).toBeUndefined()
	})

	it('offers windows, the tree and scroll only with the helper, and says what is still off', async () => {
		const plain = await DarwinAdapter.create()
		expect(plain.capabilities.uiTree).toBeUndefined()
		expect(plain.capabilities).not.toHaveProperty('windowNamedKeys')
		expect(plain.capabilities.supportedActions).not.toContain('scroll')

		const helper = new ScriptedHelper({
			permissions: () => ({
				accessibility: false,
				screenCapture: false,
				app: 'Namzu Computer Use',
				steps: ['Accessibility: turn on "Namzu Computer Use".'],
			}),
			scroll: () => ({ done: true }),
		})
		const handle = createMacA11yHost({ spawnHelper: () => helper })
		if (!handle) throw new Error('no handle')
		const onPointer = vi.fn()
		const adapter = await DarwinAdapter.create({
			ax: handle,
			scale: async () => 2,
			onPointer,
		})
		expect(adapter.capabilities).toMatchObject({
			windows: true,
			windowCapture: true,
			uiTree: true,
			maxClickCount: 3,
		})
		const namedKeys = [
			['pageup', 'page_up', 116],
			['pagedown', 'page_down', 121],
			['tab', 'tab', 48],
			['escape', 'escape', 53],
			['backspace', 'backspace', 51],
			['space', 'space', 49],
			['enter', 'enter', 76],
			...[122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111].map(
				(code, index) => [`f${index + 1}`, `f${index + 1}`, code] as const,
			),
		] as const
		expect(adapter.capabilities).toMatchObject({
			windowNamedKeys: namedKeys.map(([name]) => name),
		})
		for (const [, key, code] of namedKeys) {
			expect(keyEventOf(key)).toEqual({ code, flags: [] })
		}
		expect(adapter.capabilities.supportedActions).toContain('scroll')
		expect(adapter.backend).toContain('namzu-helper')
		expect(adapter.fallbackReason).toContain('Namzu Computer Use still needs permission')
		await adapter.execute({
			type: 'scroll',
			at: { x: 400, y: 200 },
			direction: 'down',
			amount: 5,
		})
		expect(helper.asked.find((r) => r.cmd === 'scroll')).toMatchObject({
			x: 200,
			y: 100,
			amount: 5,
		})
		expect(onPointer).toHaveBeenCalledExactlyOnceWith({ kind: 'scroll', x: 200, y: 100 })
	})

	it('works as before when the helper cannot start, and says why', async () => {
		const handle = {
			host: new MacA11yHost({ spawnHelper: () => new ScriptedHelper({}) }),
			prepare: async () => ({
				ok: false as const,
				reason: 'swiftc is missing',
			}),
		}
		const adapter = await DarwinAdapter.create({ ax: handle })
		expect(adapter.capabilities.uiTree).toBeUndefined()
		expect(adapter.fallbackReason).toContain('swiftc is missing')
		await expect(adapter.uiSnapshot?.()).rejects.toThrow('swiftc is missing')
	})
})

describe('picking a file in an open or save panel through the tree', () => {
	const WIN = (name: string) => node(0, -1, 'AXWindow', name)
	const panelNodes = (extra: ReturnType<typeof node>[]) => [
		WIN('Open'),
		node(1, 0, 'AXButton', 'Cancel', { actions: ['invoke'] }),
		node(2, 0, 'AXButton', 'Open', { actions: ['invoke'] }),
		node(3, 0, 'AXTextField', 'Search', { actions: ['value'] }),
		...extra,
	]
	const tree = (nodes: ReturnType<typeof node>[]) => simpleTree({ nodes, total: nodes.length })

	it('types the path into a Go to the folder sheet that is open, presses Go, then Open', async () => {
		const sheet = [
			node(4, 0, 'AXSheet', 'Go to the folder:'),
			node(5, 4, 'AXTextField', 'Go to the folder:', { actions: ['value'] }),
			node(6, 4, 'AXButton', 'Go', { actions: ['invoke'] }),
		]
		let step = 0
		const { surface, helper } = setup({
			snapshot: () => tree(step === 0 ? panelNodes(sheet) : panelNodes([])),
			act: (request) => {
				if (
					request.action === 'invoke' &&
					(request.fingerprint as { nameHash: string }).nameHash === '6'
				)
					step = 1
				return { done: true, verified: true }
			},
		})
		const result = await surface.pickFile('/Users/me/notes.txt', { windowId: 501 })
		expect(result).toMatchObject({ ok: true, via: 'go_sheet', detail: 'pressed Open' })
		const acts = helper.asked.filter((r) => r.cmd === 'act')
		expect(acts.map((a) => [a.action, (a.fingerprint as { nameHash: string }).nameHash])).toEqual([
			['set_value', '5'],
			['invoke', '6'],
			['invoke', '2'],
		])
		expect(acts[0]).toMatchObject({ value: '/Users/me/notes.txt' })
		// No key was posted: the panel does not receive posted key events.
		expect(helper.asked.some((r) => r.cmd === 'key' || r.cmd === 'type')).toBe(false)
	})

	it('uses a save panel’s name field, which takes a full path, and presses Save', async () => {
		const nodes = [
			WIN('Save'),
			node(1, 0, 'AXButton', 'Cancel', { actions: ['invoke'] }),
			node(2, 0, 'AXButton', 'Save', { actions: ['invoke'] }),
			node(3, 0, 'AXTextField', 'Save As:', { actions: ['value'] }),
		]
		const { surface, helper } = setup({ snapshot: () => tree(nodes), act: () => ({ done: true }) })
		const result = await surface.pickFile('/tmp/out.txt')
		expect(result).toMatchObject({ ok: true, via: 'path_field', detail: 'pressed Save' })
		expect(helper.asked.filter((r) => r.cmd === 'act').map((a) => a.action)).toEqual([
			'set_value',
			'invoke',
		])
	})

	it('opens Go to Folder through the tree when the panel offers it and no sheet is open', async () => {
		const goButton = node(4, 0, 'AXButton', 'Go to Folder…', { actions: ['invoke'] })
		const sheet = [
			node(5, 0, 'AXSheet', 'Go to the folder:'),
			node(6, 5, 'AXTextField', '', { actions: ['value'] }),
			node(7, 5, 'AXButton', 'Go', { actions: ['invoke'] }),
		]
		let opened = false
		const { surface, helper } = setup({
			snapshot: () => tree(panelNodes([goButton, ...(opened ? sheet : [])])),
			act: (request) => {
				if ((request.fingerprint as { nameHash: string }).nameHash === '4') opened = true
				return { done: true }
			},
		})
		const result = await surface.pickFile('~/Documents/a.txt', { confirm: false })
		expect(result).toMatchObject({ ok: true, via: 'go_sheet' })
		expect(
			helper.asked
				.filter((r) => r.cmd === 'act')
				.map((a) => (a.fingerprint as { nameHash: string }).nameHash),
		).toEqual(['4', '6', '7'])
	})

	it('says what is missing instead of guessing', async () => {
		const { surface } = setup({ snapshot: () => simpleTree() })
		expect(await surface.pickFile('/x')).toMatchObject({
			ok: false,
			detail: expect.stringContaining('no open or save panel'),
		})
		const { surface: bare } = setup({ snapshot: () => tree(panelNodes([])) })
		expect(await bare.pickFile('/x')).toMatchObject({
			ok: false,
			via: 'browse',
			detail: expect.stringContaining('sidebar'),
		})
		expect(await bare.pickFile('docs/a.txt')).toMatchObject({
			ok: false,
			detail: expect.stringContaining('absolute'),
		})
		expect(await bare.pickFile('  ')).toMatchObject({ ok: false })
	})

	it('walks the browser by name when the panel has no field for a path (the usual open panel)', async () => {
		let state = -1
		const nodes = () => {
			const base = [
				WIN('Open'),
				node(1, 0, 'AXButton', 'Cancel', { actions: ['invoke'] }),
				node(2, 0, 'AXButton', 'Open', { actions: ['invoke'] }),
				node(3, 0, 'AXTextField', '', { actions: ['value'] }),
				node(4, 3, 'AXButton', 'search', { actions: ['invoke'] }),
				node(5, 0, 'AXOutline', 'sidebar'),
				node(6, 5, 'AXRow', '', { actions: ['selectionItem'] }),
				node(7, 6, 'AXStaticText', 'me'),
				node(8, 0, 'AXBrowser', 'column view'),
				node(9, 8, 'AXList', ''),
				node(10, 9, 'AXGroup', '', { actions: ['invoke'] }),
				node(11, 10, 'AXTextField', '', { value: 'docs', actions: ['value'] }),
			]
			if (state >= 1)
				base.push(
					node(12, 8, 'AXList', ''),
					node(13, 12, 'AXGroup', '', { actions: ['invoke'] }),
					node(14, 13, 'AXTextField', '', { value: 'a.txt', actions: ['value'] }),
				)
			return base
		}
		const { surface, helper } = setup({
			snapshot: () => tree(nodes()),
			act: (request) => {
				const id = (request.fingerprint as { nameHash: string }).nameHash
				if (id === '6') state = 0
				if (id === '10') state = 1
				return { done: true }
			},
		})
		const result = await surface.pickFile('/Users/me/docs/a.txt', {
			windowId: 501,
			home: '/Users/me',
		})
		expect(result).toMatchObject({ ok: true, via: 'browse', detail: 'pressed Open' })
		const acts = helper.asked.filter((r) => r.cmd === 'act')
		expect(acts.map((a) => [a.action, (a.fingerprint as { nameHash: string }).nameHash])).toEqual([
			['select', '6'],
			['select', '10'],
			['select', '13'],
			['invoke', '2'],
		])
		// The panel's search field was never typed into.
		expect(acts.some((a) => a.action === 'set_value')).toBe(false)
		expect(helper.asked.some((r) => r.cmd === 'key' || r.cmd === 'type')).toBe(false)
		state = -1
		expect(await surface.pickFile('/Users/me/missing/a.txt', { home: '/Users/me' })).toMatchObject({
			ok: false,
			detail: expect.stringContaining('"missing" is not in the folder'),
		})
	})

	it('does not take a same-named entry of the old column for the next step', async () => {
		let state = -1
		let stale = 0
		const nodes = () => {
			const base = [
				WIN('Open'),
				node(1, 0, 'AXButton', 'Cancel', { actions: ['invoke'] }),
				node(2, 0, 'AXButton', 'Open', { actions: ['invoke'] }),
				node(5, 0, 'AXOutline', 'sidebar'),
				node(6, 5, 'AXRow', '', { actions: ['selectionItem'] }),
				node(7, 6, 'AXStaticText', 'me'),
				node(8, 0, 'AXBrowser', 'column view'),
				node(9, 8, 'AXList', ''),
				node(10, 9, 'AXGroup', '', { actions: ['invoke'] }),
				node(11, 10, 'AXTextField', '', { value: 'docs', actions: ['value'] }),
			]
			if (state >= 1 && stale <= 0)
				base.push(
					node(12, 8, 'AXList', ''),
					node(13, 12, 'AXGroup', '', { actions: ['invoke'] }),
					node(14, 13, 'AXTextField', '', { value: 'docs', actions: ['value'] }),
				)
			stale -= 1
			return base
		}
		const { surface, helper } = setup({
			snapshot: () => tree(nodes()),
			act: (request) => {
				const id = (request.fingerprint as { nameHash: string }).nameHash
				if (id === '6') state = 0
				if (id === '10') {
					state = 1
					stale = 3
				}
				return { done: true }
			},
		})
		await surface.pickFile('/Users/me/docs/docs', { windowId: 501, home: '/Users/me' })
		const acts = helper.asked.filter((r) => r.cmd === 'act')
		expect(acts.map((a) => (a.fingerprint as { nameHash: string }).nameHash)).toEqual([
			'6',
			'10',
			'13',
			'2',
		])
	})

	it('counts the file as picked when the panel closes under the last press', async () => {
		let closed = false
		const panel = [
			WIN('Open'),
			node(1, 0, 'AXButton', 'Cancel', { actions: ['invoke'] }),
			node(2, 0, 'AXButton', 'Open', { actions: ['invoke'] }),
			node(5, 0, 'AXOutline', 'sidebar'),
			node(6, 5, 'AXRow', '', { actions: ['selectionItem'] }),
			node(7, 6, 'AXStaticText', 'me'),
			node(9, 0, 'AXList', ''),
			node(10, 9, 'AXGroup', '', { actions: ['invoke'] }),
			node(11, 10, 'AXTextField', '', { value: 'a.txt', actions: ['value'] }),
		]
		const { surface } = setup({
			snapshot: () => (closed ? simpleTree() : tree(panel)),
			act: (request) => {
				if ((request.fingerprint as { nameHash: string }).nameHash === '10') {
					closed = true
					throw Object.assign(new Error('the control does not have that property'), {
						code: 'error',
					})
				}
				return { done: true }
			},
		})
		expect(
			await surface.pickFile('/Users/me/a.txt', { windowId: 501, home: '/Users/me' }),
		).toMatchObject({
			ok: true,
			via: 'browse',
			detail: 'the panel opened the file',
		})
	})
})
