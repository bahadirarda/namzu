// Transcript, approval, memory and notification fixes, in the real app with a scripted model:
// a command stopped while it ran (not "failed", and its sent file stays out of the composer), the
// approval card for a generated script (headline, Open script, honest note, no Timeout), a refused
// command row (copy button in the row, command in an expandable block), a memory write row and the
// delete dialog. Nothing is timed against the clock: each step waits for what it shows.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/transcript-fixes.test.mjs
// Pictures: NAMZU_FIX_SHOTS=<dir>.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 60_000
const SHOTS = process.env.NAMZU_FIX_SHOTS

async function shot(w, name) {
	if (!SHOTS) return
	// Every transition has ended, so the picture shows the settled screen and not a fade.
	await expect
		.poll(() => w.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity).length), {
			timeout: T,
		})
		.toBe(0)
	mkdirSync(SHOTS, { recursive: true })
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

function flow(name, options, body) {
	test(name, { timeout: 240_000 }, async () => {
		const world = await createWorld(options)
		let failed = true
		try {
			await launch(world)
			await openProject(world)
			await body(world)
			assert.deepEqual(world.faults ?? [], [], 'the renderer raised no uncaught errors')
			failed = false
		} finally {
			await dispose(world, { failed })
		}
	})
}

const card = (w) => w.page.getByRole('region', { name: 'Permission to act' })
const accept = (w) => card(w).getByRole('button', { name: 'Allow once', exact: true })
const reject = (w) => card(w).getByRole('button', { name: 'Deny', exact: true })

/** No element's box runs past the window's right edge or is wider than the window. */
async function noOverflow(w, selector) {
	const wide = await w.page.evaluate((sel) => {
		const width = document.documentElement.clientWidth
		return [...document.querySelectorAll(sel)].filter((el) => {
			const r = el.getBoundingClientRect()
			return r.width > 0 && (r.right > width + 1 || r.left < -1)
		}).length
	}, selector)
	assert.equal(wide, 0, `${selector} stays inside the window`)
}

flow(
	'a command stopped while it ran is not a failure, and its sent file does not come back',
	{
		files: { 'notes.txt': 'Attached notes' },
		rules: [
			{
				match: /run the long job/i,
				steps: [
					{
						tool: 'bash',
						args: { command: 'node -e "setTimeout(() => {}, 60000)"', description: 'Build the long report' },
					},
					{ text: 'Done.' },
				],
			},
		],
	},
	async (w) => {
		await w.app.evaluate((_electron, path) => {
			globalThis.__e2eDialog.open = [path]
		}, join(w.project, 'notes.txt'))
		await w.page.getByRole('button', { name: 'Add', exact: true }).click()
		await w.page.getByRole('menuitem', { name: /Add files or photos/ }).click()
		await expect(w.page.getByText('notes.txt', { exact: true }).first()).toBeVisible()
		await send(w, 'Please run the long job')
		await expect(card(w)).toBeVisible({ timeout: T })
		await accept(w).click()
		const row = w.page.locator('.tool[data-tool-state="running"]').first()
		await expect(row).toBeAttached({ timeout: T })
		await w.page.getByRole('button', { name: 'Stop reply' }).click()
		await expect(w.page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0, { timeout: T })
		// The turn's header does not count a stopped command as failed.
		const body = await w.page.locator('.transcript, .normal-transcript').first().innerText()
		assert.doesNotMatch(body, /command failed|commands failed/)
		// The row says what happened, in plain words.
		const turn = w.page.locator('.turn-activity').first()
		await turn.locator('.activity-trigger').first().click()
		await expect(w.page.getByText('Stopped while running. It may have finished.')).toBeVisible({
			timeout: T,
		})
		// The message the engine took keeps its file; the composer is empty.
		await expect(w.page.locator('.composer-wrap').getByText('notes.txt', { exact: true })).toHaveCount(0)
		await shot(w, 'stopped-command')
	},
)

flow(
	'the approval card for a generated script says what it is for and opens the script',
	{
		rules: [
			{
				match: /make the workbook/i,
				steps: [
					{
						tool: 'write',
						args: { path: 'make_evm.py', content: 'print("hello")\n' },
					},
					{
						tool: 'bash',
						args: {
							command: 'python3 make_evm.py',
							timeout: 120000,
							description: 'Create evm.xlsx from the attached CSV',
						},
					},
					{ text: 'Made it.' },
				],
			},
		],
	},
	async (w) => {
		await send(w, 'Please make the workbook')
		await expect(card(w)).toBeVisible({ timeout: T })
		await accept(w).click() // the script file itself
		await expect(card(w).getByRole('heading', { name: 'Run this command?' })).toBeVisible({
			timeout: T,
		})
		await expect(card(w).getByText('Create evm.xlsx from the attached CSV')).toBeVisible()
		await expect(card(w).getByText(/This runs a script, make_evm\.py/)).toBeVisible()
		await expect(card(w).getByText('Timeout')).toHaveCount(0)
		await expect(card(w).getByText('Details', { exact: true })).toHaveCount(0)
		await noOverflow(w, '.approval-card *')
		await shot(w, 'script-approval-card')
		await card(w).getByRole('button', { name: 'Open script' }).click()
		await expect(w.page.getByRole('tab', { name: /make_evm\.py/ })).toBeVisible({ timeout: T })
		await shot(w, 'script-opened')
		await reject(w).click()
	},
)

flow(
	'a refused command keeps its copy button in the row and its command in an expandable block',
	{
		rules: [
			{
				match: /install it/i,
				steps: [
					{ tool: 'bash', args: { command: 'namzu mcp approve install.sh' } },
					{ text: 'It was refused.' },
				],
			},
		],
	},
	async (w) => {
		await send(w, 'Please install it')
		await expect(w.page.getByText('It was refused.').first()).toBeVisible({ timeout: T })
		// The reply did one thing, so the refused command's row is its line: there is no line to open first.
		await expect(w.page.locator('.activity-trigger')).toHaveCount(0)
		const row = w.page.locator('.turn-activity-lone .tool-blocked-line')
		await expect(row).toBeAttached({ timeout: T })
		// The copy button sits in the row's own line, level with the row's text.
		const copy = row.getByRole('button', { name: 'Copy command' })
		const [rowBox, copyBox] = await Promise.all([row.boundingBox(), copy.boundingBox()])
		assert.ok(rowBox && copyBox)
		assert.ok(copyBox.y >= rowBox.y - 1 && copyBox.y + copyBox.height <= rowBox.y + rowBox.height + 1)
		// No tooltip carries the command; the row opens to it.
		await expect(w.page.locator('[data-tool-state="failed"] [title*="install.sh"]')).toHaveCount(0)
		await row.locator('.tool-trigger').click()
		await expect(w.page.locator('[data-blocked-command] code')).toContainText('install.sh')
		await noOverflow(w, '.tool *')
		await shot(w, 'blocked-command-row')
	},
)

flow(
	'a saved note shows as a row with Open, and deleting it says what stays',
	{
		rules: [
			{
				match: /remember the limit/i,
				steps: [
					{ tool: 'search_tools', args: { query: 'select:save_memory' } },
					{
						tool: 'save_memory',
						args: {
							title: 'Budget limit',
							summary: 'The budget limit is 500',
							content: 'The budget limit is 500',
						},
					},
					{ text: 'Noted.' },
				],
			},
		],
	},
	async (w) => {
		await send(w, 'Please remember the limit')
		await expect(w.page.getByText('Noted.').first()).toBeVisible({ timeout: T })
		// Looking for the tool is not an action of its own, so the note's row is the reply's line.
		await expect(w.page.locator('.activity-trigger')).toHaveCount(0)
		const note = w.page.locator('.turn-activity-lone .tool-kind-memory')
		await expect(note).toContainText('Saved a note', { timeout: T })
		await expect(note.getByRole('button', { name: 'Open' })).toBeVisible()
		await expect(w.page.locator('.tool-kind-command')).toHaveCount(0)
		await shot(w, 'memory-saved-row')
		await note.getByRole('button', { name: 'Open' }).click()
		await expect(w.page.getByText('Memory files', { exact: false }).first()).toBeVisible({
			timeout: T,
		})
		await w.page.getByRole('button', { name: 'Open', exact: true }).first().click()
		const dialog = w.page.locator('[data-memory-dialog]')
		await expect(dialog).toBeVisible({ timeout: T })
		await dialog.getByText('Budget limit').first().click()
		await expect(dialog.getByRole('button', { name: 'Find conversations that mention this' })).toBeVisible({
			timeout: T,
		})
		await dialog.getByRole('button', { name: 'Find conversations that mention this' }).click()
		await expect(dialog.getByText(/mentions? this\./)).toBeVisible({ timeout: T })
		await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
		const confirm = w.page.getByRole('dialog').filter({ hasText: 'Delete this memory?' })
		await expect(confirm).toContainText('Earlier conversations that mention it are not changed', { timeout: T })
		await expect(confirm).not.toContainText('will not recall it again')
		await noOverflow(w, '.dialog-popup *')
		await shot(w, 'memory-delete-dialog')
	},
)
