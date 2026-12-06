import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playwrightCliPath } from '../chromium-install.js'
import { LocalProvider } from '../context-providers.js'
import type { LocalBrowserPlan } from '../detect.js'
import { BrowserUnavailableError } from '../errors.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-browser-install-'))
})
afterEach(() => {
	rmSync(home, { recursive: true, force: true })
})

const chromiumPlan: LocalBrowserPlan = {
	engine: 'local',
	platform: 'win32',
	browser: 'chromium',
	headless: true,
	display: true,
	warnings: [],
}
const context = { tag: 'context' } as unknown as BrowserContext
const missing = new Error(
	"browserType.launchPersistentContext: Executable doesn't exist at C:\\x\\chrome.exe",
)

function provider(
	options: Partial<ConstructorParameters<typeof LocalProvider>[1]>,
	notes: string[] = [],
	plan: LocalBrowserPlan = chromiumPlan,
) {
	return new LocalProvider(
		{
			profile: 'default',
			sessionId: 'ses_1',
			home: () => home,
			note: (text: string) => void notes.push(text),
		},
		{ plan, ...options },
	)
}

describe("Playwright's Chromium on a computer with no Chrome or Edge", () => {
	it('is downloaded the first time it is missing, with one line saying so, and the launch is tried again', async () => {
		const notes: string[] = []
		const launch = vi.fn().mockRejectedValueOnce(missing).mockResolvedValueOnce(context)
		const installChromium = vi.fn(async () => ({ ok: true }))
		const opened = await provider({ launch, installChromium }, notes).open()
		expect(opened.context).toBe(context)
		expect(installChromium).toHaveBeenCalledTimes(1)
		expect(launch).toHaveBeenCalledTimes(2)
		expect(notes).toHaveLength(1)
		expect(notes[0]).toMatch(/downloading its own browser \(about 150 MB\), once/)
		opened.lease?.release()
	})

	it('says plainly that the download did not work, and where to try again', async () => {
		const launch = vi.fn().mockRejectedValue(missing)
		const installChromium = vi.fn(async () => ({
			ok: false,
			message: 'The download did not finish.',
		}))
		const error = await provider({ launch, installChromium })
			.open()
			.catch((e: unknown) => e)
		expect(error).toBeInstanceOf(BrowserUnavailableError)
		expect((error as Error).message).toMatch(
			/could not download its browser\. The download did not finish\./,
		)
		expect((error as Error).message).toMatch(/namzu browser install/)
		expect(launch).toHaveBeenCalledTimes(1)
	})

	it('is not downloaded when an installed Chrome is the plan, or for another kind of launch failure', async () => {
		const installChromium = vi.fn(async () => ({ ok: true }))
		const chrome = { ...chromiumPlan, browser: 'chrome' as const, channel: 'chrome' as const }
		const launch = vi.fn().mockRejectedValue(missing)
		await expect(provider({ launch, installChromium }, [], chrome).open()).rejects.toThrow(
			/was not found where it should be/,
		)
		const other = vi.fn().mockRejectedValue(new Error('Missing X server or $DISPLAY'))
		await expect(provider({ launch: other, installChromium }).open()).rejects.toThrow(
			/needs a display/,
		)
		expect(installChromium).not.toHaveBeenCalled()
	})

	it('keeps the old instruction when downloading by itself is off', async () => {
		const launch = vi.fn().mockRejectedValue(missing)
		await expect(provider({ launch }).open()).rejects.toThrow(/namzu browser install/)
		expect(launch).toHaveBeenCalledTimes(1)
	})
})

describe('the Playwright command line', () => {
	it('is found next to the package manifest', () => {
		expect(playwrightCliPath(() => join('/pw', 'playwright-core', 'package.json'))).toBe(
			join('/pw', 'playwright-core', 'cli.js'),
		)
	})
})
