import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectHandBack, projectRowButton, wasHandedBack } from './row-focus.js'

afterEach(() => vi.unstubAllGlobals())

describe('the button of a project row', () => {
	beforeEach(() => vi.stubGlobal('CSS', { escape: (value: string) => value }))
	const drawn = (folded: boolean) => ({ closest: () => (folded ? {} : null) })
	const page = (...buttons: ReturnType<typeof drawn>[]) =>
		vi.stubGlobal('document', { querySelectorAll: () => buttons })

	it('is the one that can take the keyboard', () => {
		const listed = drawn(false)
		page(drawn(true), listed)
		expect(projectRowButton('a')).toBe(listed)
	})

	it('is none for a row in a folded section', () => {
		page(drawn(true))
		expect(projectRowButton('a')).toBeNull()
	})
})

describe('a keyboard that comes back by itself', () => {
	let next: (target: object) => void = () => {}
	beforeEach(() => {
		vi.stubGlobal('document', {
			addEventListener: (_type: string, listener: (event: { target: object }) => void) => {
				let heard = false
				next = (target) => {
					if (!heard) listener({ target })
					heard = true
				}
			},
		})
	})
	const element = () => ({}) as Element

	it('is one handed back when it comes to that button', () => {
		const button = element()
		expectHandBack(button)
		next(button)
		expect(wasHandedBack(button)).toBe(true)
		expect(wasHandedBack(button)).toBe(false)
	})

	it('is the person arriving once the keyboard has been elsewhere', () => {
		const button = element()
		expectHandBack(button)
		next(element())
		next(button)
		expect(wasHandedBack(button)).toBe(false)
	})

	it('asks nothing of a row that is not there', () => {
		expect(() => expectHandBack(null)).not.toThrow()
	})
})
