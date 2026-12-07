import { expect, it } from 'vitest'
import { lightboxStep } from './image-lightbox.js'

it('steps through a message pictures and stops at both ends', () => {
	expect(lightboxStep(10, 6, 1)).toBe(7)
	expect(lightboxStep(10, 6, -1)).toBe(5)
	expect(lightboxStep(10, 9, 1)).toBe(9)
	expect(lightboxStep(10, 0, -1)).toBe(0)
	expect(lightboxStep(1, 0, 1)).toBe(0)
})

import { viewerKeyAction } from './image-lightbox.js'

const key = (k: string, extra: Record<string, boolean> = {}) => ({
	key: k,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	shiftKey: false,
	...extra,
})

it('maps the viewer keys to zoom, fit, actual size and turning', () => {
	expect(viewerKeyAction(key('+'))).toBe('in')
	expect(viewerKeyAction(key('='))).toBe('in')
	expect(viewerKeyAction(key('-'))).toBe('out')
	expect(viewerKeyAction(key('0'))).toBe('fit')
	expect(viewerKeyAction(key('1'))).toBe('actual')
	expect(viewerKeyAction(key('r'))).toBe('turn-right')
	expect(viewerKeyAction(key('R', { shiftKey: true }))).toBe('turn-left')
	expect(viewerKeyAction(key('c'))).toBeUndefined()
	// A shortcut with a modifier is the system's, not the viewer's.
	expect(viewerKeyAction(key('r', { ctrlKey: true }))).toBeUndefined()
})
