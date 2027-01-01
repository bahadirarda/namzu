import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { BackgroundJobRegistry } from '../registry.js'

/**
 * A job ends with its command's own process, and what the command left running
 * lives on. While the command is still running, `kill` takes its whole process
 * group with it.
 *
 * The program a command starts beside itself connects to a socket the test
 * holds: an answer on it proves the program alive and its closing proves it
 * gone, without reading a clock. It exits when the test ends the connection, or
 * when the test's own process goes.
 */

const skip = process.platform === 'win32'

describe.skipIf(skip)('a job and the process group of its command', () => {
	let dir: string
	let server: Server
	let connection: Promise<Socket>
	let connected: Socket | undefined
	let registry: BackgroundJobRegistry

	beforeEach(async () => {
		registry = new BackgroundJobRegistry()
		dir = mkdtempSync(join(tmpdir(), 'namzu-job-group-'))
		connection = new Promise((resolve) => {
			server = createServer((socket) => {
				connected = socket
				resolve(socket)
			})
		})
		server.listen(join(dir, 's'))
		await once(server, 'listening')
	})
	afterEach(async () => {
		// A test that failed half way leaves its job running.
		await Promise.all(registry.list('o').map((job) => registry.kill(job.id)))
		connected?.destroy()
		connected = undefined
		server.close()
		rmSync(dir, { recursive: true, force: true })
	})

	/** A program that answers each thing sent to it and ends with the connection. */
	const program = (): string => {
		const source = [
			`const s = require("node:net").connect(${JSON.stringify(join(dir, 's'))})`,
			's.on("data", (d) => s.write(d))',
			's.on("close", () => process.exit(0))',
		].join(';')
		return `'${process.execPath}' -e '${source}'`
	}

	const answers = async (socket: Socket): Promise<string> => {
		const answer = once(socket, 'data')
		socket.write('ping')
		return String((await answer)[0])
	}

	it('ends with the shell code when the shell exits, and leaves its child running', async () => {
		const exits: string[] = []
		registry.onExit((job) => exits.push(`${job.id}:${job.status}:${job.exitCode}`))
		const job = registry.start({
			owner: 'o',
			command: `${program()} & exit 7`,
			workingDirectory: process.cwd(),
		})
		// The child runs until the test ends it: a job that waited for the group
		// would never get here.
		await registry.waitForExit(job.id)
		expect(registry.get(job.id).status).toBe('exited')
		expect(registry.get(job.id).exitCode).toBe(7)
		expect(exits).toEqual([`${job.id}:exited:7`])

		const child = await connection
		expect(await answers(child)).toBe('ping')
		// Stopping a finished job no longer reaches what it left.
		expect((await registry.kill(job.id)).status).toBe('exited')
		expect(await answers(child)).toBe('ping')
		expect(exits).toEqual([`${job.id}:exited:7`])
	})

	it('takes the child with it when a running job is killed', async () => {
		const job = registry.start({
			owner: 'o',
			command: `${program()} & wait`,
			workingDirectory: process.cwd(),
		})
		const child = await connection
		child.on('error', () => undefined)
		const gone = once(child, 'close')
		expect(registry.get(job.id).status).toBe('running')
		expect(await answers(child)).toBe('ping')
		child.resume()
		const stopped = await registry.kill(job.id)
		expect(stopped.status).toBe('killed')
		await gone
	})

	// Real processes, and the stop answers only after the grace it allows them.
	it('answers a stop though a program no signal reaches still holds its output', async () => {
		// A session of its own and an empty environment, from a parent that is gone: neither the
		// group, nor the tag, nor a parent names it any more, and it keeps the job's pipes open.
		writeFileSync(
			join(dir, 'away.cjs'),
			[
				`const s = require('node:net').connect(${JSON.stringify(join(dir, 's'))})`,
				"s.on('data', (d) => s.write(d))",
				"s.on('close', () => process.exit(0))",
			].join('\n'),
		)
		writeFileSync(
			join(dir, 'between.cjs'),
			"require('node:child_process').spawn(process.execPath, ['away.cjs'], { detached: true, env: {}, stdio: 'inherit' }).unref()",
		)
		const job = registry.start({
			owner: 'o',
			command: `'${process.execPath}' between.cjs; echo gone; sleep 45`,
			workingDirectory: dir,
		})
		const away = await connection
		await registry.waitForOutput(job.id, { literal: 'gone', timeoutMs: 20_000 })

		const stopped = await registry.kill(job.id)

		expect(stopped.status).toBe('killed')
		expect(stopped.exitedAt).toBeDefined()
		// Out of reach is not ended: it still answers, and the stop no longer waits for it.
		expect(await answers(away)).toBe('ping')
	}, 30_000)
})
