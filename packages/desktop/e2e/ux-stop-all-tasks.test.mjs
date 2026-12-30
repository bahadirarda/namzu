// Stop all in the Background tasks pane asks first, and counts what still runs while it asks.
// Real Electron app, real CLI host, scripted provider. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-stop-all-tasks.test.mjs
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 60_000
const command = (name) => ({
	tool: 'bash',
	args: { command: `while [ ! -f ${name} ]; do sleep 0.2; done`, description: `waits for ${name}`, run_in_background: true },
})

test('Stop all asks first, follows what still runs and goes away with it', { timeout: 300_000 }, async () => {
	const gates = mkdtempSync(join(tmpdir(), 'namzu-stop-gates-'))
	const world = await createWorld({
		answerHistory: 'stop all tasks',
		env: { NAMZU_NETWORK: 'off', NAMZU_E2E_GATE_DIR: gates },
		files: { 'README.md': '# fixture' },
		rules: [
			{
				match: /^Start three commands/,
				steps: [command('one'), command('two'), command('three'), { text: 'All three are running.' }],
			},
			{
				match: /^Start two more/,
				steps: [command('four'), command('five'), { text: 'Both are running.' }],
			},
			{
				match: /^Start the last three/,
				steps: [command('six'), command('seven'), command('eight'), { text: 'The last three are running.' }],
			},
		],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		const page = world.page
		const release = (name) => writeFileSync(join(world.project, name), '')
		const allow = async (times, done) => {
			for (let i = 0; i < times; i += 1) await page.getByRole('button', { name: 'Allow once', exact: true }).click({ timeout: T })
			await expect(page.getByText(done, { exact: true })).toBeVisible({ timeout: T })
		}
		await send(world, 'Start three commands')
		await allow(3, 'All three are running.')

		await page.getByRole('button', { name: /^Background tasks/ }).first().click()
		const pane = page.getByTestId('tasks-pane')
		await expect(pane).toBeVisible({ timeout: T })
		const running = pane.locator('[data-section="running"] .task')
		await expect(running).toHaveCount(3, { timeout: T })
		const stopAll = page.getByRole('button', { name: 'Stop all', exact: true })
		const question = page.getByRole('alertdialog')

		await stopAll.click()
		await expect(question).toContainText('Stop 3 tasks?')
		await expect(question.getByRole('button', { name: 'Stop tasks' })).toBeFocused()
		release('one')
		await expect(question).toContainText('Stop 2 tasks?', { timeout: T })
		await question.getByRole('button', { name: 'Keep running' }).click()
		await expect(question).toHaveCount(0)
		await expect(running).toHaveCount(2)
		await expect(stopAll).toBeFocused()

		await stopAll.click()
		await question.getByRole('button', { name: 'Stop tasks' }).click()
		await expect(question).toHaveCount(0)
		await expect(running).toHaveCount(0, { timeout: T })
		await expect(stopAll).toHaveCount(0)

		// One task alone is stopped from its row, and the question goes when the last one ends by itself.
		await send(world, 'Start two more')
		await allow(2, 'Both are running.')
		await expect(running).toHaveCount(2, { timeout: T })
		await stopAll.click()
		await expect(question).toContainText('Stop 2 tasks?')
		release('four')
		await expect(question).toContainText('Stop 1 task?', { timeout: T })
		release('five')
		await expect(question).toHaveCount(0, { timeout: T })
		await expect(stopAll).toHaveCount(0)

		// A command already stopping is neither counted nor asked again. The engine gets no stop until
		// the hold is taken away.
		await send(world, 'Start the last three')
		await allow(3, 'The last three are running.')
		await expect(running).toHaveCount(3, { timeout: T })
		const hold = join(gates, `${basename(world.project)}.stop.hold`)
		writeFileSync(hold, '')
		await running.filter({ hasText: 'six' }).getByRole('button', { name: /^Stop / }).click()
		await expect.poll(() => existsSync(hold.replace(/hold$/, 'held')), { timeout: T }).toBe(true)
		await stopAll.click()
		await expect(question).toContainText('Stop 2 tasks?')
		await question.getByRole('button', { name: 'Stop tasks' }).click()
		await expect(question).toHaveCount(0)
		// The button cannot take the keyboard while it waits, so the pane does.
		await expect(stopAll).toBeDisabled()
		await expect(pane).toBeFocused()
		rmSync(hold)
		await expect(running).toHaveCount(0, { timeout: T })
		await expect(stopAll).toHaveCount(0)
		// And stays there once every row has moved to the finished ones.
		await expect(pane).toBeFocused()
		failed = false
	} finally {
		await dispose(world, { failed })
		rmSync(gates, { recursive: true, force: true })
	}
})
