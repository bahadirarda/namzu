import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SETTINGS_CATALOGUE } from './settings-catalogue.js'
import {
	ENGINE_SECTION_SUCCESSOR,
	LEGACY_ID_WORDS,
	PLACED_IDS,
	PLACED_PATHS,
	SETTINGS_PAGES,
	actsOnlyInTerminal,
	pageHeadings,
	placementOfId,
	placementOfPath,
} from './settings-placement.js'
import { SETTINGS_SECTIONS } from './settings-sections.js'

/** The engine's own list, as the command line keeps it. */
const CLI_DESCRIPTORS = fileURLToPath(
	new URL('../../../cli/src/config/settings-descriptors.ts', import.meta.url),
)
// Loading the engine's source through the transform is slow on a cold run.
const SLOW_IMPORT_MS = 30_000

describe('where every Desktop row lives', () => {
	it('places each catalogue id exactly once, and the catalogue reads its page from the table', () => {
		const ids = SETTINGS_CATALOGUE.map((entry) => entry.id)
		expect(new Set(ids).size).toBe(ids.length)
		for (const id of ids) expect(placementOfId(id), id).toBeDefined()
		for (const entry of SETTINGS_CATALOGUE)
			expect(entry.section).toBe(placementOfId(entry.id)?.section)
	})

	it('places nothing that the catalogue does not describe', () => {
		const known = new Set(SETTINGS_CATALOGUE.map((entry) => entry.id))
		for (const id of PLACED_IDS) expect(known.has(id), id).toBe(true)
	})
})

describe('where every engine row lives', () => {
	it(
		'places each path of the engine’s list on a page and a heading, or leaves it to the old section’s successor',
		async () => {
			const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
				SETTING_DESCRIPTORS: readonly { path: string; section: string }[]
			}
			expect(SETTING_DESCRIPTORS.length).toBeGreaterThan(150)
			// What changes only the terminal app or the command line has no row here
			// (.changeset/desktop-settings-show-what-acts.md). It is one or the other, never both.
			const missing = SETTING_DESCRIPTORS.filter(
				(d) => !placementOfPath(d.path) && !actsOnlyInTerminal(d.path),
			).map((d) => d.path)
			expect(missing).toEqual([])
			// These keep their place on a page and are drawn nowhere: the page leaves out what acts
			// only in the terminal app. No other placed path may be one of them.
			expect(PLACED_PATHS.filter(actsOnlyInTerminal).sort()).toEqual([
				'cleanupPeriodDays',
				'network.acceptMail',
				'network.autoAdmit',
				'network.enabled',
				'network.machineName',
				'network.sameComputer',
				'promptHistory',
				'skills.suggest',
				'skills.suggestMinToolCalls',
			])
			// Every engine section has a successor page, so a row from a newer engine is never unreachable.
			for (const d of SETTING_DESCRIPTORS)
				expect(ENGINE_SECTION_SUCCESSOR[d.section], d.path).toBeDefined()
			// Nothing is placed that the engine no longer describes.
			const known = new Set(SETTING_DESCRIPTORS.map((d) => d.path))
			for (const path of PLACED_PATHS) expect(known.has(path), path).toBe(true)
		},
		SLOW_IMPORT_MS,
	)
})

describe('the project overview rows', () => {
	it('sit on the Projects page, under their own heading, and no longer under an Experimental one', () => {
		for (const path of ['coordinator.enabled', 'coordinator.firstTurn'])
			expect(placementOfPath(path), path).toMatchObject({
				section: 'projects',
				heading: 'Project overview',
			})
		for (const section of SETTINGS_SECTIONS)
			expect(pageHeadings(section)).not.toContain('Experimental')
	})
})

describe('the pages', () => {
	it('are exactly the sections, each with at least one heading and no heading twice', () => {
		expect(Object.keys(SETTINGS_PAGES).sort()).toEqual([...SETTINGS_SECTIONS].sort())
		for (const section of SETTINGS_SECTIONS) {
			const headings = pageHeadings(section)
			expect(headings.length, section).toBeGreaterThan(0)
			expect(new Set(headings).size, section).toBe(headings.length)
			for (const block of SETTINGS_PAGES[section])
				expect(
					(block.ids?.length ?? 0) + (block.paths?.length ?? 0),
					`${section}/${block.heading}`,
				).toBeGreaterThan(0)
		}
	})

	it('no longer hold an Agent, Tools, Telemetry, Updates or Speech page', () => {
		for (const old of ['agent', 'tools', 'telemetry', 'updates', 'speech'])
			expect(Object.keys(SETTINGS_PAGES)).not.toContain(old)
	})

	it('answer to the old section names as search words, for the rows that moved', () => {
		expect(LEGACY_ID_WORDS.standingInstructions).toContain('Agent')
		expect(LEGACY_ID_WORDS['browser-cookies']).toContain('Tools')
		expect(LEGACY_ID_WORDS.version).toContain('Updates')
		expect(LEGACY_ID_WORDS.voice).toContain('Speech')
	})

	it('put the moved rows where the owner’s map says', () => {
		const at = (path: string) => placementOfPath(path)
		expect(at('memory.recall')).toMatchObject({ section: 'your-namzu', heading: 'Memory' })
		expect(at('outputStyle')).toMatchObject({ section: 'your-namzu', heading: 'Replies' })
		expect(at('browser.enabled')).toMatchObject({ section: 'capabilities' })
		expect(at('compaction.strategy')).toMatchObject({
			section: 'capabilities',
			heading: 'Long conversations',
		})
		expect(at('limits.costLimitUsd')).toMatchObject({
			section: 'usage',
			heading: 'Spending limits',
		})
		expect(at('limits.maxResponseTokens')).toMatchObject({ section: 'models' })
		expect(at('promptHistory')).toMatchObject({ section: 'privacy', heading: 'History' })
		expect(at('telemetry.otlp.endpoint')).toMatchObject({ section: 'privacy', heading: 'Traces' })
		expect(at('skills.builtin')).toMatchObject({ section: 'plugins', heading: 'Skills' })
		expect(at('network.enabled')).toMatchObject({
			section: 'capabilities',
			heading: 'Your Namzu network',
		})
		// The terminal app's notification and command line update rows are not drawn here
		// (.changeset/desktop-settings-show-what-acts.md).
		for (const path of ['tui.notifications', 'updates.auto', 'fast', 'permissions.defaultMode']) {
			expect(at(path), path).toBeUndefined()
			expect(actsOnlyInTerminal(path), path).toBe(true)
		}
		// A name that only starts like a hidden one is not hidden with it.
		for (const path of ['fastModel', 'workflow.enabled', 'permissions.outsideRoot'])
			expect(actsOnlyInTerminal(path), path).toBe(false)
		expect(placementOfId('keep-awake-working')).toMatchObject({
			section: 'desktop',
			heading: 'Keep awake',
		})
		expect(placementOfId('voice-shortcut')).toMatchObject({
			section: 'keyboard',
			heading: 'Global shortcuts',
		})
		expect(placementOfId('trusted-folders')).toMatchObject({ section: 'projects' })
		expect(placementOfId('screen-recording')).toMatchObject({ section: 'privacy' })
		expect(placementOfId('terminal-code-link')).toBeUndefined()
	})
})

describe('the computer use model rows', () => {
	it('keeps the enable and safety controls first, with tuning and bar settings grouped apart', () => {
		const model = placementOfPath('computerUse.model')
		const suggest = placementOfPath('computerUse.suggestFastModel')
		const enabled = placementOfPath('computerUse.enabled')
		const foreground = placementOfPath('computerUse.foreground')
		const deniedApps = placementOfPath('computerUse.deniedApps')
		const barFullAccess = placementOfId('screen-task-full-access')
		expect(model).toBeDefined()
		expect(suggest).toBeDefined()
		expect(enabled).toMatchObject({
			section: 'computer-use',
			heading: 'App permissions',
		})
		expect(foreground).toMatchObject({
			section: 'computer-use',
			heading: 'App permissions',
		})
		expect(deniedApps).toMatchObject({
			section: 'computer-use',
			heading: 'App permissions',
		})
		expect(model).toMatchObject({
			section: 'computer-use',
			heading: 'Models and diagnostics',
		})
		expect(suggest).toMatchObject({
			section: 'computer-use',
			heading: 'Models and diagnostics',
		})
		expect(barFullAccess).toMatchObject({
			section: 'computer-use',
			heading: 'Computer Use bar',
		})
		expect(pageHeadings('computer-use').indexOf('Computer Use bar')).toBeLessThan(
			pageHeadings('computer-use').indexOf('App permissions'),
		)
		expect(enabled?.order).toBeLessThan(model?.order ?? Number.POSITIVE_INFINITY)
		for (const key of ['fastModel', 'reasoningModel']) {
			expect(placementOfPath(`computerUse.${key}`)).toMatchObject({
				heading: 'Models and diagnostics',
				section: 'computer-use',
			})
		}
	})

	it('gives image generation its own place beside code tools', () => {
		expect(placementOfPath('imageGeneration.enabled')).toMatchObject({
			section: 'capabilities',
			heading: 'Image generation',
		})
	})
})
