import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./image-lightbox.css', import.meta.url), 'utf8')

describe('image viewer layout', () => {
	it('keeps the picture room clear of the header band and the pager', () => {
		expect(css).toMatch(/--image-lightbox-top:\s*calc\(var\(--frame-header-height\)/)
		// The picture is fitted by script into the stage, which fills what the padding leaves.
		expect(css).toMatch(
			/padding:\s*var\(--image-lightbox-top\) var\(--image-lightbox-side\) var\(--image-lightbox-bottom\)/,
		)
		expect(css).toMatch(/\.image-lightbox-stage \{[^}]*width:\s*100%[^}]*height:\s*100%/s)
		expect(css).not.toMatch(/960px/)
	})

	it('puts the close button left of the window buttons and inside the header band', () => {
		const close = css.match(/\.image-lightbox-close \{[^}]*\}/)?.[0] ?? ''
		expect(close).toContain('right: calc(var(--frame-controls-inset) + 12px)')
		expect(close).toMatch(/top:\s*calc\(\(var\(--frame-header-height\) - 36px\) \/ 2\)/)
	})
})
