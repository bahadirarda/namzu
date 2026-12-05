import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isFromFrame } from './document-preview.js'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, 'document-preview.tsx'), 'utf8')

describe('the frame that draws a document', () => {
	it('answers only to messages from its own frame', () => {
		const inside = {}
		expect(isFromFrame(inside, { contentWindow: inside })).toBe(true)
		expect(isFromFrame({}, { contentWindow: inside })).toBe(false)
		expect(isFromFrame(null, { contentWindow: null })).toBe(false)
		expect(isFromFrame(inside, null)).toBe(false)
	})
	it('Owner decision: no allow-same-origin; the frame takes its sandbox from one place', () => {
		expect(source).toContain('sandbox={VIEWER_FRAME_SANDBOX}')
		expect(source).not.toContain('allow-same-origin')
		expect(source).not.toMatch(/innerHTML|dangerouslySetInnerHTML/)
	})
})
