// A command's step is titled with its description in the tense of the moment: "Building the long
// report" while it runs, "Ran the tests" when it has, the Turkish verb in its own endings, and a
// description that starts with an unlisted word exactly as the model wrote it. Each step waits for
// what it shows; nothing is timed against the clock.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/command-titles.test.mjs
// Pictures: NAMZU_FIX_SHOTS=<dir>.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 60_000
const SHOTS = process.env.NAMZU_FIX_SHOTS

async function shot(w, name) {
	if (!SHOTS) return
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

flow(
	'a running command is titled in the present tense and a finished one in the past',
	{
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
		await send(w, 'Please run the long job')
		await expect(card(w)).toBeVisible({ timeout: T })
		await accept(w).click()
		const row = w.page.locator('.tool[data-tool-state="running"]').first()
		await expect(row).toBeAttached({ timeout: T })
		await expect(w.page.getByText('Building the long report').first()).toBeVisible({ timeout: T })
		await shot(w, 'command-title-running')
		await w.page.getByRole('button', { name: 'Stop reply' }).click()
		await expect(w.page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0, { timeout: T })
	},
)

flow(
	'finished commands read in the past tense, in English and Turkish, and an unlisted verb stays as written',
	{
		rules: [
			{
				match: /check the project/i,
				steps: [
					{ tool: 'bash', args: { command: 'echo one', description: 'Run package b tests' } },
					{ tool: 'bash', args: { command: 'echo two', description: 'Testleri çalıştır' } },
					{ tool: 'bash', args: { command: 'echo three', description: 'Syntax-check the package a source file' } },
					{ tool: 'bash', args: { command: 'echo four', description: 'Count lines and show totals' } },
					{ text: 'All four ran.' },
				],
			},
		],
	},
	async (w) => {
		await send(w, 'Please check the project')
		await expect(w.page.getByText('All four ran.', { exact: true })).toBeVisible({ timeout: T })
		const turn = w.page.locator('.turn-activity').first()
		await turn.locator('.activity-trigger').first().click()
		for (const title of [
			'Ran package b tests',
			'Testleri çalıştırdı',
			'Syntax-check the package a source file',
			'Counted lines and showed totals',
		]) {
			await expect(w.page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: T })
		}
		// The muted part is the verb: the first word, the Turkish title's last word, and nothing where no verb is known.
		const muted = async (title) => {
			const main = w.page.locator('.tool-main', { hasText: title }).first()
			return main.locator('.tool-verb').allTextContents()
		}
		assert.deepEqual(await muted('Ran package b tests'), ['Ran'])
		assert.deepEqual(await muted('Testleri çalıştırdı'), ['çalıştırdı'])
		assert.deepEqual(await muted('Syntax-check the package a source file'), [])
		assert.deepEqual(await muted('Counted lines and showed totals'), ['Counted'])
		await shot(w, 'command-titles-done')
	},
)
