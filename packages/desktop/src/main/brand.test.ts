import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	activeBrand,
	brandDialogOptions,
	brandName,
	brandNativeDialogs,
	brandProblems,
	brandWords,
	initBrand,
	ownAppNamesWith,
	setBrandForTest,
} from './brand.js'
import { recoveryCardPage, recoveryCardText } from './recovery-card.js'
import { productTitle } from './test-profile.js'

const scratch = () => mkdtempSync(join(tmpdir(), 'desk-brand-'))
const localBrand = (
	home: string,
	productName = 'DT Harness',
	extra: Record<string, unknown> = {},
) => {
	mkdirSync(join(home, 'brand'), { recursive: true })
	writeFileSync(
		join(home, 'brand', 'brand.json'),
		JSON.stringify({
			manifestVersion: 1,
			kind: 'brand',
			tenant: 'DT Harness Ltd',
			brand: { productName, shortName: 'DTH', ...extra },
		}),
	)
}
const env = { NAMZU_BRAND_POLICY_DIR: '/nonexistent-brand-policy' }

afterEach(() => setBrandForTest(null))

describe('the brand of the main process', () => {
	it('is Namzu with no pack', () => {
		expect(initBrand(scratch(), env)).toBeNull()
		expect(brandName()).toBe('Namzu')
		expect(brandWords('Namzu could not start')).toBe('Namzu could not start')
		expect(productTitle(undefined, brandName())).toBe('Namzu')
	})

	it('reads the local brand and names it everywhere main speaks', () => {
		const home = scratch()
		localBrand(home)
		initBrand(home, env)
		expect(activeBrand()?.trust).toBe('unverified')
		expect(brandName()).toBe('DT Harness')
		expect(brandWords('Open Namzu')).toBe('Open DT Harness')
		expect(productTitle(undefined, brandName())).toBe('DT Harness')
		expect(productTitle('scratch', brandName())).toBe('DT Harness (test: scratch)')
	})

	it('keeps Namzu when the pack is refused, and says why', () => {
		const home = scratch()
		mkdirSync(join(home, 'brand'), { recursive: true })
		writeFileSync(join(home, 'brand', 'brand.json'), '{"kind":"brand"')
		initBrand(home, env)
		expect(brandName()).toBe('Namzu')
		expect(brandProblems()[0]).toMatch(/not used/)
	})

	it("adds the brand to the names of the app's own windows and keeps the ones it had", () => {
		expect(ownAppNamesWith(['Namzu', 'Electron'])).toEqual(['Namzu', 'Electron'])
		const home = scratch()
		localBrand(home)
		initBrand(home, env)
		expect(ownAppNamesWith(['Namzu', 'Electron', 'Namzu.exe'])).toEqual([
			'Namzu',
			'Electron',
			'Namzu.exe',
			'DT Harness',
			'DTH',
		])
	})

	it("rewrites a dialog's words, not its other fields", () => {
		const home = scratch()
		localBrand(home)
		initBrand(home, env)
		expect(
			brandDialogOptions({
				type: 'warning',
				title: 'Namzu',
				message: 'Namzu is busy',
				detail: 'Quit Namzu?',
				buttons: ['Quit Namzu', 'OK'],
				defaultId: 1,
			}),
		).toEqual({
			type: 'warning',
			title: 'DT Harness',
			message: 'DT Harness is busy',
			detail: 'Quit DT Harness?',
			buttons: ['Quit DT Harness', 'OK'],
			defaultId: 1,
		})
		expect(brandDialogOptions({ message: 'x' }, null)).toEqual({ message: 'x' })
	})

	it('wraps every dialog function once, with or without a window', () => {
		const calls: unknown[][] = []
		const dialog = {
			showMessageBox: vi.fn((...a: unknown[]) => calls.push(a)),
			showMessageBoxSync: vi.fn((...a: unknown[]) => calls.push(a)),
			showErrorBox: vi.fn(),
		}
		const plain = { ...dialog }
		brandNativeDialogs(plain, null)
		expect(plain.showMessageBox).toBe(dialog.showMessageBox)
		const home = scratch()
		localBrand(home)
		initBrand(home, env)
		brandNativeDialogs(dialog)
		dialog.showMessageBox({ message: 'Namzu' })
		dialog.showMessageBox({ webContents: {} }, { message: 'Namzu' })
		dialog.showMessageBoxSync({ title: 'Namzu' })
		const errorBox = vi.fn()
		const withError = { showMessageBox: vi.fn(), showErrorBox: errorBox }
		brandNativeDialogs(withError)
		withError.showErrorBox('Namzu couldn’t start', 'Restart Namzu')
		expect(errorBox).toHaveBeenCalledWith('DT Harness couldn’t start', 'Restart DT Harness')
		expect(calls[0]?.[0]).toEqual({ message: 'DT Harness' })
		expect(calls[1]?.[1]).toEqual({ message: 'DT Harness' })
		expect(calls[2]?.[0]).toEqual({ title: 'DT Harness' })
	})

	it('the recovery card names the brand in its words and its page title', () => {
		expect(recoveryCardText({ kind: 'load-failed', errorCode: -6 } as never, 'win32').title).toBe(
			'Namzu could not open its window',
		)
		const home = scratch()
		localBrand(home, 'DT <Harness>' as string)
		initBrand(home, env)
		// markup in a name is refused by the pack rules, so no brand is in force
		expect(brandName()).toBe('Namzu')
		localBrand(home)
		initBrand(home, env)
		const text = recoveryCardText({ kind: 'hung', reloads: 2 } as never, 'win32')
		expect(text.title).toBe('DT Harness stopped responding')
		expect(text.details.join(' ')).toContain('ended by DT Harness')
		const page = recoveryCardPage({ kind: 'hung', reloads: 2 } as never, {
			platform: 'win32',
			appearance: 'dark',
		})
		expect(page).toContain('<title>DT Harness</title>')
	})
})
