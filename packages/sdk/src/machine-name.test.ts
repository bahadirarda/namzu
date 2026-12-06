import { describe, expect, it } from 'vitest'
import {
	MACHINE_NAME_COUNT,
	generateAnotherMachineName,
	generateMachineName,
} from './machine-name.js'

describe('machine names', () => {
	it('is two lowercase words joined by a hyphen', () => {
		for (let i = 0; i < 200; i++) expect(generateMachineName()).toMatch(/^[a-z]+-[a-z]+$/)
	})

	it('follows the random source, so a fixed source gives a fixed name', () => {
		expect(generateMachineName(() => 0)).toBe('amber-acorn')
		expect(generateMachineName((max) => max - 1)).toBe('warm-willow')
	})

	it('has room for many names', () => {
		expect(MACHINE_NAME_COUNT).toBeGreaterThanOrEqual(1000)
	})

	it('another is never the same as the current one', () => {
		const sequence = [0, 0, 0, 0, 1, 1]
		let i = 0
		const next = () => sequence[i++ % sequence.length] as number
		expect(generateAnotherMachineName('amber-acorn', next)).toBe('bold-anchor')
	})
})
