import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'

import { holdHostOutput } from '../../../tools/command-shell.js'
import { BackgroundJobLimitError, BackgroundJobRegistry, bindOwner } from '../registry.js'

/**
 * A foreground command moved to the background is already running: it is taken
 * over even past the job count, and a character the move cut in two arrives
 * whole.
 */

function fakeChild() {
	return Object.assign(new EventEmitter(), {
		pid: 2_147_483_000 as number | undefined,
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: () => true,
		unref: () => {},
	})
}

type Child = Parameters<ReturnType<typeof bindOwner>['adopt']>[0]['child']

async function exited(registry: BackgroundJobRegistry, id: string, child: EventEmitter) {
	child.emit('exit', 0, null)
	child.emit('close', 0, null)
	await registry.waitForExit(id)
}

describe('taking over a running command', () => {
	it('joins a character cut in two by the move', async () => {
		const registry = new BackgroundJobRegistry()
		const jobs = bindOwner(registry, 'o')
		const child = fakeChild()
		const bytes = Buffer.from('ş done\n')
		// The call had read the first byte of the letter when it let go.
		holdHostOutput(child, { stdout: bytes.subarray(0, 1) })

		const job = jobs.adopt({
			command: 'build',
			child: child as unknown as Child,
			initialOutput: [{ stream: 'stdout', text: 'started\n' }],
		})
		child.stdout.write(bytes.subarray(1))
		await exited(registry, job.id, child)

		expect(registry.read(job.id).chunk).toBe('started\nş done\n')
	})

	it('keeps a moved command past the job count and still refuses a new one', () => {
		const registry = new BackgroundJobRegistry({ maxJobsPerOwner: 1 })
		const jobs = bindOwner(registry, 'o')
		const first = jobs.adopt({ command: 'one', child: fakeChild() as unknown as Child })
		const second = jobs.adopt({ command: 'two', child: fakeChild() as unknown as Child })

		expect(second.id).not.toBe(first.id)
		expect(registry.list('o')).toHaveLength(2)
		expect(() =>
			registry.start({
				owner: 'o',
				command: 'three',
				workingDirectory: '.',
				spawn: () => ({ child: fakeChild() as unknown as Child }),
			}),
		).toThrow(BackgroundJobLimitError)
	})
})
