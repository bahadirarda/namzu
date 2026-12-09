import { describe, expect, it } from 'vitest'
import { PROJECT_CONTEXT_METHOD, createProjectContextHolder } from './desktop-project-context.js'

describe('the project context the app sends', () => {
	const overview = { sessionId: 's', projectId: 'p', projectName: 'Garden' }

	it('keeps that the project has no folder, and nothing else about it', () => {
		const holder = createProjectContextHolder()
		holder.extensions[PROJECT_CONTEXT_METHOD]?.({ overview: { ...overview, folderless: true } })
		expect(holder.read().overview).toEqual({ ...overview, folderless: true })
	})

	it('leaves the flag out for a project with a folder, and for anything but true', () => {
		const holder = createProjectContextHolder()
		holder.extensions[PROJECT_CONTEXT_METHOD]?.({ overview })
		expect(holder.read().overview).toEqual(overview)
		holder.extensions[PROJECT_CONTEXT_METHOD]?.({ overview: { ...overview, folderless: 'yes' } })
		expect(holder.read().overview).toEqual(overview)
	})
})
