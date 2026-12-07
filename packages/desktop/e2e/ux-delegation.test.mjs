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
		// The subagent is one row, "Running subagent <name>", while it works; the child's own activity is in its panel
		// (docs/cli/desktop.md, "Delegated work").
		await expect(world.page.locator('.tool-summary', { hasText: 'Running subagent Inspect fixture' })).toBeVisible()
		await world.page.locator('.tool-summary', { hasText: /subagent Inspect fixture/ }).click()
		const pane = world.page.getByRole('region', { name: 'Subagent' })
		await expect(pane.getByText('Read the child fixture file.', { exact: true })).toBeVisible()
		world.model.release('next-tool')
		// glob also finishes at once, so the step shows in the child's own transcript.
		const steps = pane.locator('.activity-trigger').first()
		if ((await steps.getAttribute('aria-expanded')) === 'false') await steps.click()
		await expect(pane.getByText('Listed *.txt · 1 file', { exact: true })).toBeVisible()
		await world.page.getByRole('button', { name: 'Stop', exact: true }).click()
		await expect(world.page.getByText('The parent reply continued.', { exact: true })).toBeVisible()
		await world.app.close()
		await launch(world)
		await expect(world.page.getByText('The parent reply continued.', { exact: true })).toBeVisible()
		// A subagent's row is a row of its turn's work group (docs/cli/desktop.md, "Delegated work"): open the
		// group, and the row opens the agent's panel.
		await world.page.locator('.turn-activity .activity-trigger').first().click()
		await world.page.locator('.tool-kind-delegate .tool-trigger').first().click()
		await expect(world.page.getByRole('region', { name: 'Subagent' })
			.getByText('Read the child fixture file.', { exact: true })).toBeVisible()
	} finally {
		await dispose(world)
	}
})
