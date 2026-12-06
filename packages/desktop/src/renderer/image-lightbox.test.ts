import { expect, it } from 'vitest'
import { lightboxStep } from './image-lightbox.js'

it('steps through a message pictures and stops at both ends', () => {
	expect(lightboxStep(10, 6, 1)).toBe(7)
	expect(lightboxStep(10, 6, -1)).toBe(5)
	expect(lightboxStep(10, 9, 1)).toBe(9)
	expect(lightboxStep(10, 0, -1)).toBe(0)
	expect(lightboxStep(1, 0, 1)).toBe(0)
})
