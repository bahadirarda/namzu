import { expect, it, vi } from 'vitest'
import type { ProjectView } from '../shared/protocol.js'
import { ConnectingProjects } from './connecting-projects.js'

const project = (status: ProjectView['status']): ProjectView => ({
	id: 'p',
	name: 'p',
	path: '/p',
	trusted: status === 'ready',
	status,
})

it('hands over the project itself once it is not connecting any more', async () => {
	const waits = new ConnectingProjects()
	waits.set([project('connecting')])
	const settled = vi.fn()
	const both = [waits.settled('p').then(settled), waits.settled('p').then(settled)]
	waits.set([project('connecting')])
	await Promise.resolve()
	expect(settled).not.toHaveBeenCalled()
	const ready = project('ready')
	waits.set([ready])
	await Promise.all(both)
	expect(settled.mock.calls).toEqual([[ready], [ready]])
	expect(await waits.settled('p')).toBe(ready)
})

it('goes on with nothing when the project is taken off the list', async () => {
	const waits = new ConnectingProjects()
	waits.set([project('connecting')])
	const settled = waits.settled('p')
	waits.set([])
	expect(await settled).toBeUndefined()
})
