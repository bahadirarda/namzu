// What the person sees when Namzu starts a subagent, in the real app: the row in the conversation, the
// "working" chip above the message box, the panel with what the agent was asked, its steps and its totals,
// writing to it while it works, and the panel after it finished (no message box any more).
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/subagent-panel.test.mjs
// Pictures go to $SUBAGENT_SHOTS when set.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProjectHome, send } from './harness.mjs'

const SHOTS = process.env.SUBAGENT_SHOTS

async function shot(world, name) {
	if (!SHOTS) return
	mkdirSync(SHOTS, { recursive: true })
	await world.page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** Nothing sticks out sideways, the panel is inside the window and its parts are whole. */
async function audit(world, label) {
	const bad = await world.page.evaluate(() => {
		const found = []
		const pane = document.querySelector('.subagent-pane')
		if (!pane) return ['the panel is not open']
		const box = pane.getBoundingClientRect()
		if (box.width < 240) found.push(`the panel is only ${Math.round(box.width)} wide`)
		if (box.left < 0 || box.right > window.innerWidth + 0.5) found.push('the panel leaves the window')
		for (const part of pane.querySelectorAll('header, footer, .compact-composer, .subagent-pane-task')) {
			const r = part.getBoundingClientRect()
			if (r.right > box.right + 0.5 || r.left < box.left - 0.5) found.push(`${part.className || part.tagName} sticks out`)
		}
		if (pane.scrollWidth > pane.clientWidth + 1) found.push('the panel scrolls sideways')
		if (document.documentElement.scrollWidth > window.innerWidth + 1) found.push('the window scrolls sideways')
		return found
	})
	assert.deepEqual(bad, [], `${label}: layout audit`)
}

test('a subagent shows as a row and a chip, opens in a panel, takes a message while it works and ends with totals', { timeout: 240_000 }, async () => {
	const world = await createWorld({
		answerHistory: 'subagent fixture',
		env: { NAMZU_NETWORK: 'off' },
		files: { 'fixture.txt': 'Fixture text' },
		rules: [
			{
				match: /^Summarise the folder/,
				steps: [
					{
						tool: 'Agent',
						args: {
							description: 'Summarise the working folder',
							prompt: 'Count the files in the folder and report.',
							subagent_type: 'explore',
							run_in_background: true,
						},
					},
					{ text: 'A subagent is counting the files.' },
				],
			},
			{
				match: /^Count the files in the folder/,
				steps: [
					{ tool: 'read', args: { path: 'fixture.txt' } },
					{ hold: 'next-tool', tool: 'glob', args: { pattern: '*.txt' } },
					{ hold: 'child-reply', text: 'The folder holds one file.' },
				],
			},
			// What the conversation says once the agent's result comes back to it.
			{ match: /^A task you launched has finished/, steps: [{ text: 'The subagent found one file.' }] },
			{ match: /also check the subfolders/, steps: [{ text: 'Checked the subfolders too: none.' }] },
		],
	})
	try {
		await launch(world)
		await openProjectHome(world)
		await send(world, 'Summarise the folder')
		const chip = world.page.getByRole('button', { name: '1 subagent working' })
		await expect(chip).toBeVisible()
		await shot(world, '1-row-and-chip')
		await chip.click()
		const pane = world.page.getByRole('region', { name: 'Subagent' })
		await expect(pane.getByText('Count the files in the folder and report.')).toBeVisible()
		await expect(pane.getByText('Model', { exact: true })).toBeVisible()
		const box = pane.getByRole('textbox', { name: 'Message this agent' })
		await expect(box).toBeVisible()
		// A running agent shows its steps and the working line, never a failure.
		await expect(pane.getByText('This reply could not finish.')).toHaveCount(0)
		await expect(pane.getByText(/Work incomplete/)).toHaveCount(0)
		await audit(world, 'working')
		await shot(world, '2-panel-working')
		await box.fill('Please also check the subfolders')
		await box.press('Enter')
		await expect(pane.getByText('Please also check the subfolders').first()).toBeVisible()
		await shot(world, '3-message-sent')
		world.model.release('next-tool')
		world.model.release('child-reply')
		await expect(pane.getByText('Checked the subfolders too: none.', { exact: true })).toBeVisible()
		await expect(pane.getByText(/tool calls? · .* tokens · \d+s/)).toBeVisible()
		await expect(pane.getByRole('textbox', { name: 'Message this agent' })).toHaveCount(0)
		await expect(world.page.getByRole('button', { name: /subagents? working/ })).toHaveCount(0)
		// The conversation says it once; the result's own reply is another line of the same message.
		await expect(world.page.getByText('A subagent is counting the files.', { exact: true })).toHaveCount(1)
		await expect(world.page.getByText('The subagent found one file.', { exact: true })).toHaveCount(1)
		await expect(world.page.getByText('Delegated work')).toHaveCount(0)
		// The launch is counted in the fold above the reply; what ended is one folded row above the reply that says so.
		await expect(world.page.getByRole('button', { name: /^Ran a subagent/ })).toBeVisible()
		await expect(world.page.getByText('Report from subagent')).toHaveCount(0)
		const finished = world.page.getByRole('button', { name: 'Finished a subagent' })
		await expect(finished).toBeVisible()
		await finished.click()
		const ended = world.page.locator('.finished-work .group-row', { hasText: 'Summarise the working folder' })
		await expect(ended).toBeVisible()
		await expect(ended.getByRole('button', { name: 'Open' })).toBeVisible()
		// The agent's own steps are in the panel, grouped as in the conversation.
		const childSteps = pane.locator('.activity-trigger').first()
		await expect(childSteps).toBeVisible()
		if ((await childSteps.getAttribute('aria-expanded')) === 'false') await childSteps.click()
		await expect(pane.getByText('Listed *.txt · 1 file', { exact: true })).toBeVisible()
		// The steps fade in as they open, in the panel as in the conversation: the picture waits until they are drawn in full.
		await world.page.waitForFunction(
			() => document.querySelector('.subagent-pane')?.getAnimations({ subtree: true }).length === 0,
		)
		// The totals are plain text under the reply, not a box.
		const footer = await pane.locator('.subagent-pane-footer').evaluate((node) => ({
			text: node.textContent,
			border: getComputedStyle(node).borderTopWidth,
		}))
		assert.equal(footer.border, '0px')
		assert.match(footer.text ?? '', /^\d+ tool calls? · [\d.]+K? tokens · \d+[smh]/)
		await audit(world, 'finished')
		await shot(world, '4-panel-finished')
		await pane.getByRole('button', { name: 'Make wider' }).click()
		await audit(world, 'wider')
		await shot(world, '5-panel-wider')
		// The wide button and the seam are the shell every side pane uses: narrow again, drag, reset, keys, remembered.
		await pane.getByRole('button', { name: 'Make narrower' }).click()
		const width = async () => Math.round((await world.page.locator('.subagent-pane').boundingBox()).width)
		const narrow = await width()
		await shot(world, '6-panel-narrow')
		const seam = world.page.getByRole('separator', { name: 'Resize details pane' })
		await expect(seam).toBeVisible()
		const at = await seam.boundingBox()
		const y = at.y + at.height / 2
		await world.page.mouse.move(at.x + at.width / 2, y)
		await world.page.mouse.down()
		await world.page.mouse.move(at.x + at.width / 2 - 150, y, { steps: 8 })
		await world.page.mouse.up()
		const dragged = await width()
		assert.ok(dragged >= narrow + 100, `dragging the seam widens the panel (${narrow} -> ${dragged})`)
		await audit(world, 'dragged')
		await shot(world, '7-panel-dragged-wide')
		// Remembered: closing the panel and opening the agent again keeps the width.
		await pane.getByRole('button', { name: 'Close' }).click()
		await expect(world.page.locator('.subagent-pane')).toHaveCount(0)
		await world.page.locator('.finished-work .group-row', { hasText: 'Summarise the working folder' }).getByRole('button', { name: 'Open' }).click()
		await expect(world.page.locator('.subagent-pane')).toBeVisible()
		assert.equal(await width(), dragged, 'the dragged width is remembered')
		await seam.focus()
		await world.page.keyboard.press('ArrowRight')
		await world.page.waitForFunction(
			(wanted) => Math.round(document.querySelector('.subagent-pane').getBoundingClientRect().width) === wanted,
			dragged - 16,
		)
		await seam.dblclick()
		await world.page.waitForFunction(
			(wanted) => Math.round(document.querySelector('.subagent-pane').getBoundingClientRect().width) === wanted,
			narrow,
		)
		await world.page.getByRole('region', { name: 'Subagent' }).getByRole('button', { name: 'Close' }).click()
		await expect(world.page.locator('.subagent-pane')).toHaveCount(0)
	} finally {
		await dispose(world)
	}
})
