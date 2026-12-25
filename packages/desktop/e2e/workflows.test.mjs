// A workflow in the real app: the model starts one in hypermode, a card asks first, the call reads
// "Ran workflow", its card shows the agents as dots until the run is done, the run is listed under
// Background tasks with its phases and agents (an agent opens its transcript), the end is said in one
// quiet line and the model reports it on its own, a second run is stopped from its card, and a run left
// going when the app closes offers Continue after the restart. Real Electron, real CLI host, scripted model.
// Run: pnpm -r build && cd packages/desktop && xvfb-run -a node --test e2e/workflows.test.mjs
// Pictures go to $WORKFLOW_SHOTS when set.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from './harness.mjs'

const SHOTS = process.env.WORKFLOW_SHOTS
const T = 60000

async function shot(world, name) {
	if (!SHOTS) return
	mkdirSync(SHOTS, { recursive: true })
	await world.page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** Nothing sticks out sideways: the window, the pane and the card stay whole. */
async function audit(world, label) {
	const bad = await world.page.evaluate(() => {
		const found = []
		if (document.documentElement.scrollWidth > window.innerWidth + 1) found.push('the window scrolls sideways')
		for (const node of document.querySelectorAll('.wf-card, .wf-task, .wf-review, .tasks-pane')) {
			const r = node.getBoundingClientRect()
			if (r.width > 0 && (r.left < -0.5 || r.right > window.innerWidth + 0.5))
				found.push(`${node.className} leaves the window`)
			if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX === 'visible')
				found.push(`${node.className} overflows its box`)
		}
		return found
	})
	assert.deepEqual(bad, [], `${label}: layout audit`)
}

const CHECK = `export const meta = { name: "check-three", description: "Check two areas, then write one summary", phases: [{ title: "Scan", detail: "two agents side by side" }, { title: "Summary", detail: "one agent" }] }
const found = await parallel(["alpha", "beta"].map((n) => () => agent("AGENT-SCAN " + n, { label: "scan:" + n, phase: "Scan" })))
const summary = await agent("Write one summary line for the person. AGENT-SUMMARY " + found.filter(Boolean).length, { phase: "Summary" })
return summary`

const WAIT = (name) => `export const meta = { name: "${name}", description: "Wait for one agent", phases: [{ title: "Wait", detail: "one agent that takes a while" }] }
const answer = await agent("AGENT-HOLD ${name}", { label: "wait:one", phase: "Wait" })
return answer`

const rules = [
	{
		match: /run a workflow to check things/i,
		steps: [{ tool: 'search_tools', args: { query: 'select:workflow' } }, { tool: 'workflow', args: { script: CHECK } }, { text: 'The check is running in the background.' }],
	},
	{ match: /AGENT-SCAN alpha/, steps: [{ text: 'alpha is fine' }] },
	{ match: /AGENT-SCAN beta/, steps: [{ text: 'beta is fine' }] },
	{ match: /AGENT-SUMMARY/, steps: [{ text: 'both areas are fine' }] },
	// The turn the app starts when the run ends: its message is the engine's end notice.
	{ match: /Workflow "check-three"/, steps: [{ text: 'The check finished: both areas are fine.' }] },
	{
		match: /run a second workflow that waits/i,
		steps: [{ tool: 'search_tools', args: { query: 'select:workflow' } }, { tool: 'workflow', args: { script: WAIT('wait-two') } }, { text: 'The second run is waiting.' }],
	},
	{ match: /AGENT-HOLD wait-two/, steps: [{ hold: 'never', text: 'late' }] },
	// The turn the app starts when the stopped run's end is told: without a scripted reply it would be empty and draw nothing, the end line with it.
	{ match: /Workflow "wait-two"/, steps: [{ text: 'The second run was stopped.' }] },
	{
		match: /run a third workflow that waits/i,
		steps: [{ tool: 'search_tools', args: { query: 'select:workflow' } }, { tool: 'workflow', args: { script: WAIT('wait-three') } }, { text: 'The third run is waiting.' }],
	},
	{ match: /AGENT-HOLD wait-three/, steps: [{ hold: 'never', text: 'late' }] },
	{ match: /Continue the workflow/, steps: [{ text: 'I would continue it.' }] },
]

function flow(name, body) {
	test(name, { timeout: 300_000 }, async () => {
		const world = await createWorld({ answerHistory: 'workflow fixture', env: { NAMZU_NETWORK: 'off' }, rules })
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

const approval = (w) => w.page.getByRole('region', { name: 'Permission to act' })

flow('a workflow is reviewed, runs with a live card, is listed with its agents, and ends with one line and a report', async (w) => {
	await send(w, 'Please run a workflow to check things')
	const card = approval(w)
	await expect(card.getByRole('heading', { name: 'Start a workflow?' })).toBeVisible({ timeout: T })
	await expect(card.getByText('check-three', { exact: true })).toBeVisible()
	await expect(card.locator('.wf-review-purpose')).toHaveText('Check two areas, then write one summary')
	await expect(card.getByText('Scan', { exact: true })).toBeVisible()
	await expect(card.getByText(/Up to \d+ agents? at a time, \d+ in all\./)).toBeVisible()
	await expect(card.getByText(/runs in the background/)).toBeVisible()
	// No standing yes: every start is asked about.
	await expect(card.getByRole('button', { name: /^(Allow|Always)/ })).toHaveCount(0)
	await card.getByText('Show script', { exact: true }).click()
	await expect(card.getByText('AGENT-SCAN', { exact: false }).first()).toBeVisible()
	await audit(w, 'review card')
	await shot(w, '1-review-card')
	await card.getByRole('button', { name: 'Start workflow' }).click()

	// The call reads "Ran workflow <name>" and its card shows the run.
	await expect(w.page.getByText('check-three', { exact: true }).first()).toBeVisible({ timeout: T })
	const runCard = w.page.getByTestId('workflow-card')
	await expect(runCard).toBeVisible({ timeout: T })
	await expect(runCard.getByTestId('workflow-card-line')).toContainText('Workflow · 3 agents')
	await expect(w.page.getByTestId('workflow-dots')).toBeVisible()
	await shot(w, '2-run-card')
	// It ends: one quiet line, then the model reports on its own with no message of the person's.
	await expect(w.page.getByTestId('workflow-end-line')).toContainText(
		'Background workflow completed · Check two areas, then write one summary · took',
		{ timeout: T },
	)
	await expect(w.page.getByText('The check finished: both areas are fine.', { exact: true })).toBeVisible({ timeout: T })
	await expect(w.page.getByText('Workflow "check-three"')).toHaveCount(0)
	await expect(w.page.locator('[data-testid="workflow-dots"] .wf-dot[data-kind="done"]')).toHaveCount(3)
	await audit(w, 'finished')
	// The order down the page: the row, the card, the launch turn's own words, the end line, the report.
	const top = async (locator) => (await locator.first().boundingBox()).y
	const box = async (locator) => locator.first().boundingBox()
	const rowY = await top(w.page.getByText('check-three', { exact: true }))
	const cardY = await top(w.page.getByTestId('workflow-card'))
	const launchY = await top(w.page.getByText('The check is running in the background.', { exact: true }))
	const endBox = await box(w.page.getByTestId('workflow-end-line'))
	const reportBox = await box(w.page.getByText('The check finished: both areas are fine.', { exact: true }))
	assert.ok(rowY < cardY && cardY < launchY && launchY < endBox.y && endBox.y < reportBox.y, 'row, card, launch text, end line, report: in that order')
	// The report follows the end line with ordinary paragraph spacing, no empty block between them.
	const spacing = await w.page.evaluate(() => {
		const p = document.querySelector('.message.assistant p, .message p')
		return p ? Number.parseFloat(getComputedStyle(p).marginBottom) + 24 : 24
	})
	const gap = reportBox.y - (endBox.y + endBox.height)
	assert.ok(gap <= spacing + 12, `the report follows the end line closely (gap ${gap}px)`)
	await shot(w, '3-finished')

	// The card opens the run among the Background tasks: phases and an Agent / Time table.
	await runCard.getByRole('button', { name: /Open workflow check-three/ }).click()
	const pane = w.page.getByTestId('tasks-pane')
	await expect(pane.getByText('Finished', { exact: true })).toBeVisible({ timeout: T })
	const row = pane.getByTestId('workflow-task')
	await expect(row).toContainText('check-three')
	await expect(row).toContainText('3 agents')
	await row.getByRole('button', { name: /Details of check-three/ }).click()
	const detail = row.getByTestId('workflow-detail')
	await expect(detail.getByText('Scan', { exact: true })).toBeVisible()
	await expect(detail.getByText('2/2')).toBeVisible()
	await expect(detail.getByText('1/1')).toBeVisible()
	await expect(detail.getByRole('columnheader', { name: 'Agent' }).first()).toBeVisible()
	await audit(w, 'tasks pane')
	// The pane slides in and the row opens with an animation: the picture is taken once both are still.
	await w.page.waitForTimeout(800)
	await shot(w, '4-background-tasks')
	// A narrow window (900 px): the card, the pane and the table stay whole.
	await w.page.setViewportSize({ width: 900, height: 700 })
	await w.page.waitForTimeout(500)
	await audit(w, 'narrow window')
	await shot(w, '4b-background-tasks-900')
	await w.page.setViewportSize({ width: 1280, height: 820 })

	// An agent the script did not label is named by the first words of its prompt, not a cut of it.
	await expect(detail.getByRole('button', { name: 'Write one summary line', exact: true })).toBeVisible()

	// An agent opens its own transcript in the agent panel.
	await detail.getByRole('button', { name: 'scan:alpha' }).click()
	// In the project's chat an agent's task is not drawn as words of the person's: one closed line opens to it.
	const agentPanel = w.page.getByRole('region', { name: 'Subagent' })
	await agentPanel.getByRole('button', { name: 'Full instructions from the project chat' }).click({ timeout: T })
	await expect(agentPanel.getByText('AGENT-SCAN alpha').first()).toBeVisible({ timeout: T })
	await shot(w, '5-agent-panel')
})

flow('a second run is stopped from its card and says so', async (w) => {
	await send(w, 'Please run a second workflow that waits')
	await approval(w).getByRole('button', { name: 'Start workflow' }).click({ timeout: T })
	const runCard = w.page.getByTestId('workflow-card')
	await expect(runCard).toBeVisible({ timeout: T })
	await expect(runCard).toContainText('wait-two')
	await shot(w, '6-second-running')
	await runCard.getByRole('button', { name: 'Stop workflow wait-two' }).click()
	await expect(w.page.getByTestId('workflow-end-line')).toContainText('Background workflow stopped', { timeout: T })
	await expect(w.page.getByText('The second run was stopped.', { exact: true })).toBeVisible({ timeout: T })
	await expect(runCard.getByRole('button', { name: /Stop workflow/ })).toHaveCount(0)
	await shot(w, '7-second-stopped')
})

flow('a run left going when the app closes offers Continue after the restart', async (w) => {
	await send(w, 'Please run a third workflow that waits')
	await approval(w).getByRole('button', { name: 'Start workflow' }).click({ timeout: T })
	await expect(w.page.getByTestId('workflow-card')).toBeVisible({ timeout: T })
	await expect(w.page.getByText('The third run is waiting.', { exact: true })).toBeVisible({ timeout: T })
	await relaunch(w)
	const note = w.page.getByTestId('workflow-interrupted')
	await expect(note).toContainText('was stopped when Namzu closed', { timeout: T })
	await shot(w, '8-after-restart')
	await note.getByRole('button', { name: 'Continue it' }).click()
	await expect(w.page.getByText('I would continue it.', { exact: true })).toBeVisible({ timeout: T })
})
