import { afterEach, expect, it, vi } from 'vitest'

import { ExpectedRuntimeCloseError } from './expected-close.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

// Making the engine's folder is the only other thing a start waits for; answered at once, a
// start that does not wait for the old process has spawned by the next turn of the loop.
vi.mock('node:fs/promises', async (actual) => ({
	...(await actual<typeof import('node:fs/promises')>()),
	mkdir: async () => undefined,
}))

/**
 * The app-wide engine holds the settings, the sign-ins and the scheduler. A connection says it
 * is closed as soon as the close begins, before its process has ended; the next engine waits
 * for that end. The exit is held here by hand.
 */

afterEach(() => {
	vi.restoreAllMocks()
})

function fixture() {
	const started: RuntimeClient[] = []
	// The two things a start can do while an old engine ends: ask for that end, or start beside it.
	let waited!: () => void
	const waits = new Promise<'waits for the old one'>((resolve) => {
		waited = () => resolve('waits for the old one')
	})
	let doubled!: () => void
	const doubles = new Promise<'started beside it'>((resolve) => {
		doubled = () => resolve('started beside it')
	})
	const ending = new Map<RuntimeClient, { done: Promise<void>; exit: () => void }>()
	vi.spyOn(RuntimeClient.prototype, 'start').mockImplementation(async function (
		this: RuntimeClient,
	) {
		started.push(this)
		if (started.length === 2) doubled()
	})
	vi.spyOn(RuntimeClient.prototype, 'request').mockResolvedValue({})
	// As the real one does: `closed` is said at once, the promise settles when the process ends.
	vi.spyOn(RuntimeClient.prototype, 'close').mockImplementation(function (this: RuntimeClient) {
		const known = ending.get(this)
		if (known) {
			waited()
			return known.done
		}
		let exit!: () => void
		const done = new Promise<void>((resolve) => {
			exit = resolve
		})
		ending.set(this, { done, exit })
		this.emit('closed', new ExpectedRuntimeCloseError())
		return done
	})
	const owner = new Operator({ program: process.execPath, args: [] }, () => {})
	return {
		owner,
		started,
		ending,
		next: () => Promise.race([waits, doubles]),
		async dispose() {
			const closing = owner.close()
			for (const client of started) void client.close()
			for (const item of ending.values()) item.exit()
			await closing
		},
	}
}

it.each([
	[
		'a stuck engine is replaced',
		(client: RuntimeClient) => client.emit('request-timeout', { alive: false }),
	],
	// The engine switch and a broken connection end it the same way, by closing it.
	['its connection closes', (client: RuntimeClient) => void client.close()],
])('starts the next app-wide engine only after the old process ended: %s', async (_, replace) => {
	const f = fixture()
	try {
		await f.owner.startSchedulerHost()
		const [old] = f.started
		replace(old as RuntimeClient)
		const next = f.owner.startSchedulerHost()
		expect(await f.next()).toBe('waits for the old one')
		await new Promise((resolve) => setImmediate(resolve))
		expect(f.started).toHaveLength(1)

		f.ending.get(old as RuntimeClient)?.exit()
		await next
		expect(f.started).toHaveLength(2)
		expect(f.started[1]).not.toBe(old)
	} finally {
		await f.dispose()
	}
})

it('tries again to end an old engine that would not stop, and starts none beside it', async () => {
	const f = fixture()
	try {
		await f.owner.startSchedulerHost()
		const [old] = f.started
		let attempts = 0
		vi.spyOn(old as RuntimeClient, 'close').mockImplementation(function (this: RuntimeClient) {
			attempts += 1
			if (attempts > 1) return Promise.resolve()
			this.emit('closed', new ExpectedRuntimeCloseError())
			return Promise.reject(new Error('Namzu couldn’t stop one of its background programs.'))
		})
		void (old as RuntimeClient).close().catch(() => {})
		// Whichever asks first: the attempt under way fails, so nothing is started.
		attempts = 0
		await expect(f.owner.startSchedulerHost()).rejects.toThrow('couldn’t stop')
		expect(f.started).toHaveLength(1)

		await f.owner.startSchedulerHost()
		expect(f.started).toHaveLength(2)
	} finally {
		await f.dispose()
	}
})

it('does not keep an engine that ended while its start was being finished', async () => {
	const f = fixture()
	try {
		vi.mocked(RuntimeClient.prototype.start).mockImplementationOnce(async function (
			this: RuntimeClient,
		) {
			f.started.push(this)
			this.emit('closed', new Error('gone'))
		})
		const first = f.owner.startSchedulerHost().then(
			() => 'taken on',
			(error: Error) => error.message,
		)
		// It is ended like any start that failed: asked to close, and its process then exits.
		while (!f.ending.has(f.started[0] as RuntimeClient))
			await new Promise((resolve) => setImmediate(resolve))
		f.ending.get(f.started[0] as RuntimeClient)?.exit()
		expect(await first).toContain('connection closed')

		await f.owner.startSchedulerHost()
		expect(f.started).toHaveLength(2)
	} finally {
		await f.dispose()
	}
})
