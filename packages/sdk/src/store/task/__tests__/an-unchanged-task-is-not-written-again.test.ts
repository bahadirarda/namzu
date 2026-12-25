import { mkdtempSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { SessionPaths } from '../../../session/paths.js'
import type { TaskEvent, TaskStore } from '../../../types/task/index.js'
import { generateSessionId, generateTurnId } from '../../../utils/id.js'
import { DiskTaskStore } from '../disk.js'
import { FileTaskStore } from '../file.js'

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

const sessionId = generateSessionId()

function open(kind: 'file' | 'disk') {
	const home = mkdtempSync(join(tmpdir(), 'namzu-unchanged-task-'))
	roots.push(home)
	if (kind === 'file') {
		const store = new FileTaskStore({ listId: 'team-a', rootDir: home })
		return { store, file: (id: string) => join(store.directory, `${id}.json`) }
	}
	const paths = new SessionPaths({ home, slug: '-work' })
	const store = new DiskTaskStore({ paths, session: { sessionId } })
	return {
		store: store as TaskStore,
		file: (id: string) => join(paths.tasks({ sessionId }), `${id}.json`),
	}
}

it.each(['file', 'disk'] as const)(
	'leaves the file of a task alone when a change changes nothing: %s',
	async (kind) => {
		const { store, file } = open(kind)
		const { id } = await store.create({
			sessionId,
			turnId: generateTurnId(),
			subject: 'Done long ago',
		})
		await store.update(id, { status: 'completed', metadata: { note: 'kept' } })
		const then = new Date('2026-01-01T00:00:00Z')
		utimesSync(file(id), then, then)
		const events: TaskEvent[] = []
		store.on?.((event) => events.push(event))
		// A step back of the status is refused, and the rest says what the record already says.
		const same = await store.update(id, {
			status: 'pending',
			subject: 'Done long ago',
			metadata: { note: 'kept' },
		})
		expect(statSync(file(id)).mtimeMs).toBe(then.getTime())
		expect(same).toMatchObject({ id, status: 'completed' })
		expect(events).toMatchObject([
			{ type: 'task.updated', taskId: id, previousStatus: 'completed' },
		])
		await store.update(id, { subject: 'Reworded' })
		expect(statSync(file(id)).mtimeMs).toBeGreaterThan(then.getTime())
		expect((await store.get(id))?.subject).toBe('Reworded')
	},
)
