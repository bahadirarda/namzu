// Background work reads as one continuous reply: two background agents and three background commands,
// then the wake-ups that name each job by the title the person sees. Nothing here races the clock: the
// agents answer when the test releases them, and each command ends when the test writes its file.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const A = 'Test agent: list working directory'
const B = 'Test agent: search for README files'
const C1 = 'Background command A: waits for its file'
const C2 = 'Background command B: waits for its file'
const C3 = 'Background command C: waits for its file'

const shots = process.env.NAMZU_FLOW_SHOTS

/** Every title any completion notice or job event in the request named. */
const titlesIn = (messages) => {
	const found = []
	for (const m of messages) {
		if (m.role !== 'user') continue
		const text = typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join('')
		for (const hit of text.matchAll(/^title: (.+)$/gm)) found.push(hit[1].trim())
		// A background command's own completion event names it in its summary line.
		for (const hit of text.matchAll(/^summary: (.+?) \(background job /gm)) found.push(hit[1].trim())
	}
	return found
}

/** What the model says at each wake-up: the titles it was told about since it last spoke. */
const speaker = () => {
	const said = new Set()
	let started = false
	return (messages) => {
		const fresh = [...new Set(titlesIn(messages))].filter((t) => !said.has(t))
		if (!started) {
			started = true
			return 'I started two test agents and three background commands. I will report each by its title as it finishes.'
		}
		for (const t of fresh) said.add(t)
		return fresh.length ? `Finished: ${fresh.join('; ')}.` : 'Nothing new yet.'
	}
}

test('background agents and commands read as one reply', { timeout: 300_000 }, async () => {
	const world = await createWorld({
		answerHistory: 'background flow',
		env: { NAMZU_NETWORK: 'off' },
		files: { 'README.md': '# fixture' },
		rules: [
			{ match: /^Child task one/, steps: [{ hold: 'c1', text: 'Listed the working directory: one entry.' }] },
			{ match: /^Child task two/, steps: [{ hold: 'c2', text: 'Found one README file.' }] },
			{
				match: /^Start the background work/,
				steps: [
					{ tool: 'Agent', args: { description: A, prompt: 'Child task one: list the directory.', subagent_type: 'explore', run_in_background: true } },
					{ tool: 'Agent', args: { description: B, prompt: 'Child task two: look for README files.', subagent_type: 'explore', run_in_background: true } },
					{ tool: 'bash', args: { command: 'while [ ! -f go-a ]; do sleep 0.2; done', description: C1, run_in_background: true } },
					{ tool: 'bash', args: { command: 'while [ ! -f go-b ]; do sleep 0.2; done', description: C2, run_in_background: true } },
					{ tool: 'bash', args: { command: 'while [ ! -f go-c ]; do sleep 0.2; done', description: C3, run_in_background: true } },
					{ hold: 'start', text: speaker() },
				],
			},
		],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await send(world, 'Start the background work')
		const page = world.page
		// Each command is asked about on its own card: no yes covers the ones after it.
		const card = page.getByRole('region', { name: 'Permission to act' })
		for (const command of [C1, C2, C3]) {
			await expect(card).toContainText(command, { timeout: 60_000 })
			await card.getByRole('button', { name: 'Allow once', exact: true }).click()
		}

		// While the work runs: one group. Its header says the reply is at work, with the one time on the
		// line; an agent that works on beside the reply is named by its own row and not on this line.
		const header = page.locator('.turn-activity .activity-trigger[data-live]')
		await expect(header).toContainText(/^(Working|Still waiting for a reply)· /, { timeout: 60_000 })
		await expect(header).not.toContainText('Test agent:')
		await expect(header.locator('.turn-activity-elapsed')).toHaveText(/^· (\d+m )?\d+s$/)
		// Open while it works: the rows are the work.
		await expect(header).toHaveAttribute('aria-expanded', 'true')
		const rows = page.locator('.activity-block [data-group-row], .activity-block .tool-kind-delegate')
		await expect(rows).toHaveCount(5)
		// "View live output" only on the running shell jobs; the agents open their own panel.
		await expect(page.getByRole('button', { name: 'View live output' })).toHaveCount(3)
		await expect(page.locator('.tool-kind-delegate').getByText('Open', { exact: true })).toHaveCount(2)
		if (shots) {
			mkdirSync(shots, { recursive: true })
			await page.screenshot({ path: join(shots, 'live.png') })
		}
		// At 900 wide the rows still fit: nothing in the group is wider than the group.
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 720))
		await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(900)
		// The panes move to their narrow places after the resize, so the rows are measured once that is over.
		await page.evaluate(() =>
			Promise.all(
				document
					.getAnimations()
					.filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
					.map((animation) => animation.finished.catch(() => undefined)),
			),
		)
		await expect
			.poll(
				() =>
					page.evaluate(() => {
						const block = document.querySelector('.activity-block')
						return [...block.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > block.getBoundingClientRect().right + 0.5).length
					}),
				{ message: 'elements that overflow the group at 900 wide' },
			)
			.toBe(0)
		if (shots) await page.screenshot({ path: join(shots, 'live-900.png') })
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820))
		world.model.release('start')

		// The project chat's written welcome is not a reply.
		const reply = page.locator('.message.assistant:not(.project-welcome)')
		await expect(reply.getByText('I started two test agents')).toBeVisible({ timeout: 60_000 })
		await expect(reply).toHaveCount(1)

		// Each wake-up: the work that ended, named by its title, in the same column.
		const step = async (release, title) => {
			release()
			await expect(page.getByText(`Finished: ${title}.`, { exact: true })).toBeVisible({ timeout: 60_000 })
		}
		await step(() => world.model.release('c1'), A)
		await step(() => world.model.release('c2'), B)
		await step(() => writeFileSync(join(world.project, 'go-a'), ''), C1)
		await step(() => writeFileSync(join(world.project, 'go-b'), ''), C2)
		await step(() => writeFileSync(join(world.project, 'go-c'), ''), C3)
		await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 })

		// One message for the whole turn and its wake-ups: one column, one footer, no report rows.
		await expect(reply).toHaveCount(1)
		await expect(reply.locator('.message-footer')).toHaveCount(1)
		await expect(page.getByText('Report from subagent')).toHaveCount(0)

		// The folds say what each stretch was, in the words of the fold above a reply.
		await expect(page.locator('.reply-column > .turn-activity .transcript-phase-text')).toHaveText([
			'Ran 2 subagents, ran 3 commands',
			'Finished a subagent',
			'Finished a subagent',
			'Finished a background command',
			'Finished a background command',
			'Finished a background command',
		], { timeout: 60_000 })

		// Spacing: no gap above the largest token between two pieces in the column; the text-to-fold and
		// fold-to-text gaps are the tokens themselves.
		const measure = await page.evaluate(() => {
			const px = (name) => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
			const column = document.querySelector('.reply-column')
			const kids = [...column.children].filter((el) => !el.classList.contains('message-footer') && el.getBoundingClientRect().height > 0)
			const gaps = kids.slice(1).map((el, i) => ({
				prev: kids[i].className || kids[i].tagName,
				next: el.className || el.tagName,
				gap: Math.round((el.getBoundingClientRect().top - kids[i].getBoundingClientRect().bottom) * 10) / 10,
			}))
			return { gaps, before: px('--turn-fold-before'), after: px('--turn-fold-after'), max: px('--turn-plan-gap') }
		})
		for (const { prev, next, gap } of measure.gaps) {
			if (gap > measure.max) throw new Error(`gap ${gap} between "${prev}" and "${next}" is above ${measure.max}`)
			const toFold = /turn-activity/.test(next) && /message-part/.test(prev)
			const fromFold = /turn-activity/.test(prev) && /message-part/.test(next)
			if (toFold && Math.abs(gap - measure.before) > 0.6) throw new Error(`text to fold is ${gap}, not ${measure.before}`)
			if (fromFold && Math.abs(gap - measure.after) > 0.6) throw new Error(`fold to text is ${gap}, not ${measure.after}`)
		}
		if (!measure.gaps.some(({ gap }) => gap > 0)) throw new Error('no gaps were measured')

		// The model heard the titles the person sees.
		const heard = new Set(world.model.requests.flatMap((r) => titlesIn(r.messages ?? [])))
		for (const title of [A, B, C1, C2, C3]) if (!heard.has(title)) throw new Error(`the model was not told "${title}"`)

		// A finished row opens the pane at its job; an agent opens its panel.
		if (shots) {
			// The picture of the finished turn: the column from its top, folds closed.
			await page.locator('.reply-column').first().scrollIntoViewIfNeeded()
			await page.screenshot({ path: join(shots, 'finished.png'), animations: 'disabled' })
		}
		const firstAgent = page.locator('.finished-work').first()
		await firstAgent.locator('.activity-trigger').click()
		await expect(firstAgent.locator('.group-row')).toHaveCount(1)
		await expect(firstAgent.locator('.group-row').getByRole('button', { name: 'Open' })).toBeVisible()
		if (shots) await page.screenshot({ path: join(shots, 'finished-open.png'), animations: 'disabled' })
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})
