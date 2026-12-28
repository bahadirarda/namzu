/**
 * Holding a key to talk: the watch is one connection to the Mac helper, which watches the chosen key
 * only while it is held. Proven without a Mac: a socket stands in for the helper where a built one
 * would listen, and the Swift rules are tested by the helper's own test entry.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { macHelperPaths, macHelperSourceHash, macHelperSourcePath } from '../a11y/macos-helper.js'
import { MAC_HOLD_KEYS, watchMacHoldKey } from '../a11y/macos.js'

const source = readFileSync(macHelperSourcePath(), 'utf8')

describe.skipIf(process.platform === 'win32')('watching a key that is held', () => {
	let home: string
	let server: Server | undefined
	let asked: unknown[]
	/** Resolves as the client lets the connection go. */
	let gone: Promise<void>

	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), 'h-'))
		asked = []
	})
	afterEach(async () => {
		await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)))
		server = undefined
		rmSync(home, { recursive: true, force: true })
	})

	/** A helper that looks built, and answers the first request with what `answer` sends. */
	async function helper(answer: (send: (line: object) => void, socket: Socket) => void) {
		const paths = macHelperPaths({ NAMZU_HOME: home }, macHelperSourceHash(source))
		mkdirSync(dirname(paths.executable), { recursive: true })
		writeFileSync(paths.executable, 'a stand-in that is never started\n')
		chmodSync(paths.executable, 0o700)
		writeFileSync(paths.state, JSON.stringify({ hash: paths.hash, signing: 'identity' }))
		mkdirSync(dirname(paths.socket), { recursive: true })
		let closed: () => void = () => {}
		gone = new Promise((resolve) => {
			closed = resolve
		})
		server = createServer((socket) => {
			socket.on('close', () => closed())
			socket.on('error', () => {})
			const send = (line: object) => socket.write(`${JSON.stringify(line)}\n`)
			send({ ok: true, hello: true, version: 1 })
			createInterface({ input: socket }).on('line', (line) => {
				asked.push(JSON.parse(line))
				answer(send, socket)
			})
		})
		await new Promise<void>((resolve) => server?.listen(paths.socket, resolve))
	}

	/** The watch, what it said, and a promise for the first time it says `last`. */
	function watch(last: string) {
		const said: string[] = []
		let reached: () => void = () => {}
		const done = new Promise<void>((resolve) => {
			reached = resolve
		})
		const say = (what: string) => () => {
			said.push(what)
			if (what === last) reached()
		}
		const release = watchMacHoldKey({
			env: { NAMZU_HOME: home },
			key: 'right-command',
			down: say('down'),
			up: say('up'),
			other: say('other'),
			ended: say('ended'),
		})
		return { said, done, release }
	}

	it('names the one key, tells what the helper says, and lets the connection go', async () => {
		await helper((send) => {
			send({ id: 1, ok: true })
			for (const state of ['down', 'up', 'down', 'sideways', 'other'])
				send({ event: 'hold_key', state })
		})
		const run = watch('other')
		await run.done
		expect(asked).toEqual([{ id: 1, cmd: 'hold_key', key: 'right-command' }])
		run.release?.()
		await gone
		expect(run.said).toEqual(['down', 'up', 'down', 'other'])
	})

	it('says once that there is no watch where the helper refuses', async () => {
		await helper((send) => send({ id: 1, ok: false, code: 'unknown_command' }))
		const run = watch('ended')
		await run.done
		await gone
		expect(run.said).toEqual(['ended'])
	})

	it('says that the watch is over where the helper goes', async () => {
		await helper((send, socket) => {
			send({ id: 1, ok: true })
			socket.end()
		})
		const run = watch('ended')
		await run.done
		expect(run.said).toEqual(['ended'])
	})

	it('builds nothing: without a built helper there is no watch', () => {
		expect(watch('ended').release).toBeUndefined()
	})
})

describe('the helper’s side of the watch', () => {
	it('names the same keys, ends with its connection and tests its own rules', () => {
		for (const key of MAC_HOLD_KEYS) expect(source).toContain(`HoldKey(name: "${key}"`)
		expect(source).toContain('if cmd == "hold_key" {')
		expect(source).toContain('holdWatch.ended(self)')
		expect(source).toContain('func testHoldKeyRules()')
		expect(source).toContain('\ntestHoldKeyRules()\n')
		// Which other key went down is never read.
		expect(source).toContain(
			'let code = down ? 0 : event.getIntegerValueField(.keyboardEventKeycode)',
		)
	})
})
