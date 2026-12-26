import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

test('a delegated transcript opens while the child runs and after Desktop restarts', { timeout: 180_000 }, async () => {
	const world = await createWorld({
		answerHistory: 'delegated fixture',
		env: { NAMZU_NETWORK: 'off' },
		files: { 'fixture.txt': 'Fixture text' },
		rules: [
			{
				match: /^Inspect the delegated fixture/,
				steps: [
					{
						tool: 'Agent',
						args: {
							description: 'Inspect fixture',
							prompt: 'Read the child fixture file.',
							subagent_type: 'explore',
							run_in_background: false,
						},
					},
					{ text: 'The parent reply continued.' },
				],
			},
			{
				match: /^Read the child fixture file/,
				steps: [
					{ tool: 'read', args: { path: 'fixture.txt' } },
					{ hold: 'next-tool', tool: 'glob', args: { pattern: '*.txt' } },
					{ hold: 'child-reply', text: 'The child reply was released.' },
				],
			},
		],
	})
	try {
		await launch(world)
		await openProject(world)
		await send(world, 'Inspect the delegated fixture')
		// The subagent is one row, "Running subagent <name>", while it works; the child's own activity is in its panel.
		// A running subagent does not open the turn's work by itself: its row is in the shut line until that is opened.
		const running = world.page.locator('.tool-summary', { hasText: 'Running subagent Inspect fixture' })
		await expect(running).toBeAttached()
		await expect(running).toBeHidden()
		const line = world.page.locator('.activity-trigger[data-live]')
		await expect(line).toHaveAttribute('aria-expanded', 'false')
		await line.click()
		await expect(running).toBeVisible()
		await world.page.locator('.tool-summary', { hasText: /subagent Inspect fixture/ }).click()
		const pane = world.page.getByRole('region', { name: 'Subagent' })
		// The child is a thread of the project chat, so what it was told stays folded under one line
		// until it is asked for.
		const brief = pane.getByRole('button', { name: 'Full instructions from the project chat' })
		const told = pane.getByText('Read the child fixture file.', { exact: true })
		await expect(brief).toHaveAttribute('aria-expanded', 'false')
		await expect(told).toHaveCount(0)
		await brief.click()
		await expect(told).toBeVisible()
		world.model.release('next-tool')
		// glob also finishes at once, so the step shows in the child's own transcript.
		const steps = pane.locator('.activity-trigger').first()
		if ((await steps.getAttribute('aria-expanded')) === 'false') await steps.click()
		await expect(pane.getByText('Listed *.txt · 1 file', { exact: true })).toBeVisible()
		await world.page.getByRole('button', { name: 'Stop', exact: true }).click()
		await expect(world.page.getByText('The parent reply continued.', { exact: true })).toBeVisible()
		// Its words being on screen is not its end: a reply closed before it ended is read back as one cut off.
		await expect
			.poll(
				() =>
					JSON.parse(readFileSync(join(world.userData, 'desktop-conversations.json'), 'utf8')).conversations.some(
						(row) => row.view.replied === true,
					),
				{ timeout: 60_000 },
			)
			.toBe(true)
		await world.app.close()
		await launch(world)
		await expect(world.page.getByText('The parent reply continued.', { exact: true })).toBeVisible({ timeout: 60_000 })
		// A subagent's row is a row of its turn's work group: open the
		// group (unless the choice made above was kept), and the row opens the agent's panel.
		const work = world.page.locator('.turn-activity .activity-trigger').first()
		if ((await work.getAttribute('aria-expanded')) === 'false') await work.click()
		await expect(work).toHaveAttribute('aria-expanded', 'true')
		await world.page.locator('.tool-kind-delegate .tool-trigger').first().click()
		await expect(world.page.getByRole('region', { name: 'Subagent' })
			.getByText('Read the child fixture file.', { exact: true })).toBeVisible()
	} finally {
		await dispose(world)
	}
})
