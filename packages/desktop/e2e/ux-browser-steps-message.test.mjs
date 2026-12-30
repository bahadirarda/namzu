// A message sent while several browser acts run in one call stops the acts left, in the real app: the
// engine reads that the message waits, the step running is finished, and the model gets the message next.
// The first button asks the fixture server synchronously, so the step it is pressed in lasts exactly
// until the flow has sent its message: nothing is timed.
// Real Electron app, real CLI host, scripted provider. No paid model.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-browser-steps-message.test.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 120_000

async function site() {
	const pressed = []
	const first = Promise.withResolvers()
	let held
	const server = createServer((request, response) => {
		const path = request.url ?? '/'
		if (path.startsWith('/press/')) {
			pressed.push(path.slice('/press/'.length))
			if (path === '/press/one') {
				held = response
				first.resolve()
				return
			}
			response.end()
			return
		}
		response.setHeader('content-type', 'text/html')
		response.end(`<title>Three buttons</title>
			<button onclick="const x = new XMLHttpRequest(); x.open('GET', '/press/one', false); x.send()">One</button>
			<button onclick="fetch('/press/two')">Two</button>
			<button onclick="fetch('/press/three')">Three</button>`)
	})
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	return {
		server,
		base: `http://127.0.0.1:${server.address().port}`,
		pressed,
		first: first.promise,
		release: () => held?.end(),
	}
}

test('a message sent while the browser steps run stops the steps left', { timeout: 300_000 }, async () => {
	const fixture = await site()
	const world = await createWorld({
		answerHistory: true,
		tabs: 'hidden',
		rules: [
			{
				match: /press the three buttons/i,
				steps: [
					{ tool: 'search_tools', args: { query: 'browser navigate snapshot browser_act click' } },
					{ tool: 'browser', args: { action: 'navigate', url: `${fixture.base}/` } },
					{
						tool: 'browser_act',
						args: {
							action: 'steps',
							origin: fixture.base,
							steps: ['One', 'Two', 'Three'].map((text) => ({ action: 'click', text })),
						},
					},
					{ text: 'Stopped where you wrote.' },
				],
			},
		],
	})
	writeFileSync(join(world.home, 'config.yaml'), `browser:\n  sites:\n    "${fixture.base}": act\n`)
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await send(world, 'Press the three buttons')
		await fixture.first
		const box = world.page.getByRole('textbox', { name: 'Message Namzu' })
		await box.fill('wait, leave the third one alone')
		await expect(world.page.getByRole('button', { name: 'Send to current reply' })).toBeEnabled({ timeout: T })
		await box.press('Enter')
		await expect(world.page.locator('[data-pending-tail] [data-pending-message-id]')).toHaveCount(1, { timeout: T })
		// The engine holds it once the app may queue behind it: the button answers for the next words.
		await box.fill('x')
		await expect(world.page.getByRole('button', { name: 'Send to current reply' })).toBeEnabled({ timeout: T })
		await box.fill('')
		fixture.release()
		await expect(world.page.getByText('Stopped where you wrote.').first()).toBeVisible({ timeout: T })
		assert.deepEqual(fixture.pressed, ['one'])
		const asked = JSON.stringify(world.model.requests.at(-1).messages)
		assert.match(asked, /Stopped before step 2 of 3: the person sent a message/)
		assert.equal(asked.split('leave the third one alone').length, 2, 'the message reached the model once')
		assert.deepEqual(world.faults ?? [], [])
		failed = false
	} finally {
		fixture.release()
		fixture.server.close()
		await dispose(world, { failed })
	}
})
