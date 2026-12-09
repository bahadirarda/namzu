import { describe, expect, it } from 'vitest'
import { collapsedSectionsFrom, isSidebarSection } from './sidebar-sections.js'

describe('collapsedSectionsFrom', () => {
	it('keeps known sections once each, in the sidebar order', () => {
		expect(collapsedSectionsFrom(['projects', 'pals', 'projects'])).toEqual(['pals', 'projects'])
		expect(collapsedSectionsFrom(['projects'])).toEqual(['projects'])
	})
	it('reads a missing or invalid value as nothing folded', () => {
		for (const bad of [undefined, null, 'pals', 3, {}, [], ['Pals'], ['x', 4, null]])
			expect(collapsedSectionsFrom(bad)).toEqual([])
	})
	it('drops unknown names but keeps the valid ones next to them', () => {
		expect(collapsedSectionsFrom(['future-section', 'projects', 9])).toEqual(['projects'])
	})
})

describe('the Projects and Folders sections', () => {
	it('keeps a fold saved before the Projects section existed', () => {
		expect(collapsedSectionsFrom(['pals', 'projects'])).toEqual(['pals', 'projects'])
	})
	it('reads the new id and keeps the sidebar order', () => {
		expect(collapsedSectionsFrom(['projects', 'projectsKind'])).toEqual([
			'projectsKind',
			'projects',
		])
		expect(isSidebarSection('projectsKind')).toBe(true)
	})
})

it('recognises only the three foldable sections; Recents no longer folds', () => {
	expect(['pals', 'projects', 'projectsKind'].every(isSidebarSection)).toBe(true)
	expect(isSidebarSection('recents')).toBe(false)
	expect(collapsedSectionsFrom(['recents'])).toEqual([])
	expect(isSidebarSection('archive')).toBe(false)
	expect(isSidebarSection(undefined)).toBe(false)
})
