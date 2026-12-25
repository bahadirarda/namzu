// A background command that has finished leaves nothing under the composer: its line in the conversation
// and the Background tasks pane are where it is read. Clicking the line opens the pane at that task.
// Real Electron app, real CLI host, scripted provider. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-tasks-chip.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 60_000
const SHOTS = process.env.NAMZU_E2E_SHOTS
const TITLE = 'Background command: waits for its file'
/** One picture at 1280x800 and one at 760 wide, then back to the usual window. */
const shot = async (w, name) => {
	if (!SHOTS) return
	mkdirSync(SHOTS, { recursive: true })
	for (const [width, height] of [[1280, 800], [760, 800]]) {
		await w.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), [width, height])
		await w.page.waitForFunction((target) => window.innerWidth <= target + 1, width)
		await w.page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY).map((a) => a.finished.catch(() => undefined))))
		await w.page.screenshot({ path: join(SHOTS, `${name}-${width}.png`) })
	}
	await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820))
}

test('a finished background command leaves no row under the composer and its line opens the pane', { timeout: 240_000 }, async () => {
	const world = await createWorld({
		answerHistory: 'tasks chip',
		env: { NAMZU_NETWORK: 'off' },
		files: { 'README.md': '# fixture' },
		rules: [
			{
				match: /^Start the background command/,
				steps: [
					{
						tool: 'bash',
						args: { command: 'while [ ! -f go ]; do sleep 0.2; done; echo finished-output', description: TITLE, run_in_background: true },
					},
					{ text: 'It is running in the background.' },
				],
			},
		],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await send(world, 'Start the background command')
		const page = world.page
		await page.getByRole('button', { name: 'Allow once', exact: true }).click({ timeout: T })
		await expect(page.getByText('It is running in the background.', { exact: true })).toBeVisible({ timeout: T })
		// While it runs the composer footer carries no count either.
		await expect(page.locator('[data-composer-tasks]')).toHaveCount(0)

		writeFileSync(join(world.project, 'go'), '')
		// The pane's button in the bar stops counting a run: the job ended.
		await expect(page.getByRole('button', { name: 'Background tasks', exact: true })).toBeVisible({ timeout: T })
		await expect(page.locator('[data-composer-tasks]')).toHaveCount(0)
		await expect(page.locator('.composer').getByText(/tasks? finished|running tasks?/)).toHaveCount(0)
		await shot(world, 'composer-finished')

		// The line in the conversation opens the Background tasks pane at the task.
		await expect(page.getByTestId('tasks-pane')).toHaveCount(0)
		// The finished step sits in the folded turn; open the fold to reach it.
		await page.locator('.turn-activity .activity-trigger').first().click()
		const open = page
			.locator('[data-group-row="command"], .shell-cell')
			.getByRole('button', { name: /^(Open|See it)$/ })
			.first()
		await open.click()
		await expect(page.getByTestId('tasks-pane')).toBeVisible({ timeout: T })
		await expect(page.getByTestId('tasks-pane')).toContainText('echo finished-output')
		await shot(world, 'pane-from-line')
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})
