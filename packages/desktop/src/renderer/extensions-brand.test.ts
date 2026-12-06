import { describe, expect, it } from 'vitest'
import { readExtensionRow } from '../shared/extensions-view.js'
import { mainAction, publisherLine, stateWord } from './extensions-model.js'
import { kindWord, shipsSubtitle, toRows } from './plugins-view-model.js'

const raw = (extra: Record<string, unknown> = {}) => ({
	id: 'com.cogitave.brand.dtharness',
	name: 'DT Harness',
	version: '1.0.0',
	publisher: 'DT Harness Ltd',
	state: 'ready',
	chip: 'Brand pack',
	dev: false,
	needs: [],
	enabled: true,
	licenceKind: 'none',
	languages: [],
	shownLocale: '',
	running: false,
	grants: [],
	kind: 'brand',
	brand: {
		productName: 'DT Harness',
		tenant: 'DT Harness Ltd',
		trust: 'signed',
		verifiedBy: 'Cogitave',
	},
	...extra,
})

describe('a brand pack in the Plugins list', () => {
	it('is read as a brand pack with nothing to turn on', () => {
		const row = readExtensionRow(raw())
		expect(row?.kind).toBe('brand')
		expect(row && mainAction(row)).toEqual({ kind: 'none', label: '' })
		expect(row && stateWord(row)).toEqual({ text: 'Brand pack', tone: 'on' })
		expect(row && publisherLine(row)).toBe(
			'Branded by DT Harness Ltd · verified by Cogitave · 1.0.0',
		)
	})

	it('says so when the pack on disk is not used', () => {
		const row = readExtensionRow(
			raw({
				enabled: false,
				state: 'failed',
				brand: {
					productName: 'x',
					tenant: '',
					trust: 'signed',
					problem: 'changed after it was signed',
				},
			}),
		)
		expect(row && stateWord(row)).toEqual({ text: 'Brand pack not used', tone: 'bad' })
		expect(row?.brand?.problem).toMatch(/changed/)
	})

	it('words an unverified local brand honestly, and ignores a brand field on an ordinary row', () => {
		const row = readExtensionRow(
			raw({ brand: { productName: 'DT', tenant: 'T', trust: 'unverified' } }),
		)
		expect(row && publisherLine(row)).toBe('Custom brand (not verified) · 1.0.0')
		const plain = readExtensionRow(raw({ kind: undefined }))
		expect(plain?.kind).toBeUndefined()
		expect(plain?.brand).toBeUndefined()
	})

	it('is tagged Brand pack in the Plugins list, with who it belongs to as its origin', () => {
		const extension = readExtensionRow(raw())
		const rows = toRows({
			plugins: [],
			skills: [],
			extensions: extension ? [extension] : [],
		} as never)
		expect(rows).toHaveLength(1)
		expect(rows[0]?.brand).toBe(true)
		expect(rows[0] && kindWord(rows[0])).toBe('Brand pack')
		expect(rows[0] && shipsSubtitle(rows[0])).toBe(
			'Brand pack · Branded by DT Harness Ltd · verified by Cogitave',
		)
		const plain = readExtensionRow(raw({ kind: undefined }))
		const plainRows = toRows({ plugins: [], skills: [], extensions: plain ? [plain] : [] } as never)
		expect(plainRows[0] && kindWord(plainRows[0])).toBe('Extension')
	})
})
