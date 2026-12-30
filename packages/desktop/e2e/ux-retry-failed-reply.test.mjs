import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, historySeenBy, launch, openProject, relaunch, send } from './harness.mjs'

test('Try again sends the saved message and attachment once', { timeout: 120000 }, async () => {
	const message = 'Retry İstanbul 🐈 東京'
	const attachment = 'Saved attachment contents'
	const world = await createWorld({
		// A refused key: the engine keeps no point to go on from, and sending the same message again can work.
		rules: [{ match: /Retry İstanbul/, steps: [{ status: 401, body: '{"error":{"message":"Synthetic key failure"}}' }] }],
	})
	let failed = true
	try {
		// From outside the conversation's folders, so the message carries a copy of it and not just its path.
		const outside = join(dirname(world.project), 'notes.txt')
		writeFileSync(outside, attachment)
		await launch(world)
		await openProject(world)
		await world.app.evaluate((_electron, path) => {
			globalThis.__e2eDialog.open = [path]
		}, outside)
		await world.page.getByRole('button', { name: 'Add', exact: true }).click()
		await world.page.getByRole('menuitem', { name: /Add files or photos/ }).click()
		await expect(world.page.getByText('notes.txt', { exact: true })).toBeVisible()
		await send(world, message)

		const error = world.page.locator('.turn-recovery')
		const retry = error.getByRole('button', { name: 'Try again', exact: true })
		await expect(error).toContainText('OpenAI didn’t accept your key. Check it in Settings, then send again.', { timeout: 30000 })
		await expect(retry).toBeEnabled()
		const assertAligned = async (width) => {
			await world.app.evaluate(({ BrowserWindow }, next) => {
				BrowserWindow.getAllWindows()[0].setSize(next, 820)
			}, width)
			await expect.poll(() => world.page.evaluate(() => window.outerWidth)).toBe(width)
			// The card reflows after the window settles at its new size, so wait for the laid-out
			// result instead of measuring once right after the resize.
			const misalignment = async () => {
				const [retryBox, copyBox, detailsBox] = await Promise.all([
					retry.boundingBox(),
					error.getByRole('button', { name: 'Copy', exact: true }).boundingBox(),
					error.getByRole('button', { name: 'Details', exact: true }).boundingBox(),
				])
				if (!retryBox || !copyBox || !detailsBox) return 'an action has no box'
				const center = ({ y, height }) => y + height / 2
				if (Math.abs(center(retryBox) - center(copyBox)) > 1) return 'Try again and Copy are not centred together'
				if (Math.abs(center(retryBox) - center(detailsBox)) > 1) return 'Try again and Details are not centred together'
				// The message action row reads Copy, Try again, Details (the message action row); the
				// actions abut by design (no gap), so one box's right edge equals the next one's left edge; a measured
				// sub-pixel difference is not an overlap, only a real one is.
				if (copyBox.x + copyBox.width > retryBox.x + 0.5) return 'Copy runs into Try again'
				if (retryBox.x + retryBox.width > detailsBox.x + 0.5) return 'Try again runs into Details'
				return 'aligned'
			}
			await expect.poll(misalignment, { message: `the recovery actions at ${width} px` }).toBe('aligned')
		}
		await assertAligned(700)
		await assertAligned(1280)
		const box = world.page.getByRole('textbox', { name: 'Message Namzu' })
		await box.fill('Unsent draft')
		await retry.hover()
		await expect(world.page.getByText('Goes on from where the reply stopped.', { exact: true })).toBeVisible()
		world.model.rules[0].steps = [{ text: 'The retry finished.' }]
		await retry.click()
		await expect(world.page.getByText('The retry finished.', { exact: true })).toBeVisible({ timeout: 30000 })
		await expect(box).toHaveValue('Unsent draft')
		const bubbles = () => world.page.locator('[data-message-role="user"]').filter({ hasText: message })
		await expect(bubbles()).toHaveCount(1)
		const request = world.model.requests.at(-1)
		assert.equal(historySeenBy(request, message).copies, 1)
		assert.ok(JSON.stringify(request.messages).includes(attachment))
		await relaunch(world)
		await expect(world.page.getByText('The retry finished.', { exact: true })).toBeVisible({ timeout: 30000 })
		await expect(bubbles()).toHaveCount(1)
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})

test('Try again after a step ran tells the model, not the person, that the step is done', { timeout: 120000 }, async () => {
	const message = 'List the notes, then report'
	const told = 'What that attempt did before the error is still done.'
	const listing = { tool: 'glob', args: { pattern: '*.txt' } }
	const world = await createWorld({
		rules: [{ match: /List the notes/, steps: [listing, { status: 401, body: '{"error":{"message":"Synthetic key failure"}}' }] }],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await send(world, message)
		const retry = world.page.locator('.turn-recovery').getByRole('button', { name: 'Try again', exact: true })
		await expect(retry).toBeEnabled({ timeout: 30000 })
		assert.equal(historySeenBy(world.model.requests.at(-1), told).copies, 0)
		await expect(world.page.locator('.turn-recovery')).not.toContainText('a second time')
		world.model.rules[0].steps = [listing, { text: 'Reported without listing again.' }]
		await retry.click()
		await expect(world.page.getByText('Reported without listing again.', { exact: true })).toBeVisible({ timeout: 30000 })
		assert.equal(historySeenBy(world.model.requests.at(-1), told).copies, 1)
		assert.equal(historySeenBy(world.model.requests.at(-1), message).copies, 1)
		const bubble = world.page.locator('[data-message-role="user"]')
		await expect(bubble).toHaveCount(1)
		await expect(bubble).toContainText(message)
		await expect(world.page.getByText(told)).toHaveCount(0)
		await relaunch(world)
		await expect(world.page.getByText('Reported without listing again.', { exact: true })).toBeVisible({ timeout: 30000 })
		await expect(world.page.getByText(told)).toHaveCount(0)
		assert.deepEqual(world.faults ?? [], [])
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})

test('A declined request offers another model, not the same message again', { timeout: 120000 }, async () => {
	const world = await createWorld({
		rules: [{ match: /declined/, steps: [{ status: 403, body: '{"error":{"message":"Synthetic moderation failure"}}' }] }],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await send(world, 'a declined request')
		const error = world.page.locator('.turn-recovery')
		await expect(error).toContainText('OpenAI declined this request on safety grounds. Change your message, or switch model.', { timeout: 30000 })
		await expect(error.getByRole('button', { name: 'Switch model', exact: true })).toBeEnabled()
		await expect(error.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
		await expect(error.getByRole('button', { name: /^(Try again|Retry)/ })).toHaveCount(0)
		assert.deepEqual(world.faults ?? [], [])
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})
