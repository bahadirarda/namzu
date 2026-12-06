import { describe, expect, it } from 'vitest'
import {
	MAX_PINNED_PROJECTS,
	normalizePinnedFolders,
	parseProjectPinRequest,
} from './project-pins-protocol.js'

describe('parseProjectPinRequest', () => {
	it('takes a project id and a boolean', () => {
		expect(parseProjectPinRequest('p1', true)).toEqual({ projectId: 'p1', pinned: true })
	})
	it('refuses anything else', () => {
		expect(() => parseProjectPinRequest('', true)).toThrow('Invalid project.')
		expect(() => parseProjectPinRequest(5, true)).toThrow('Invalid project.')
		expect(() => parseProjectPinRequest('p', 'yes')).toThrow('Invalid pin state.')
	})
})

describe('normalizePinnedFolders', () => {
	it('keeps strings once and drops the rest', () => {
		expect(normalizePinnedFolders(['/a', '/a', 3, '', '/b'])).toEqual(['/a', '/b'])
		expect(normalizePinnedFolders('nope')).toEqual([])
	})
	it('bounds the list', () => {
		const many = Array.from({ length: MAX_PINNED_PROJECTS + 5 }, (_, i) => `/f${i}`)
		expect(normalizePinnedFolders(many)).toHaveLength(MAX_PINNED_PROJECTS)
	})
})
