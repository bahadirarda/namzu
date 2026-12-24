import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from './harness.mjs'

const T = 90_000
const git = (cwd, ...args) =>
	execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
	})

async function write(world, name, content) {
	await send(world, `Write ${name}`)
	await world.page.getByRole('region', { name: 'Permission to act' })
		.getByRole('button', { name: 'Allow once', exact: true }).click({ timeout: T })
	await expect(world.page.getByText(content, { exact: true }).first()).toBeVisible({ timeout: T })
	await expect(world.page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0, { timeout: T })
}

const changeRule = (name, content) => ({
	match: new RegExp(`Write ${name}`),
	steps: [
		{ tool: 'read', args: { path: `${name}.txt` } },
		{ tool: 'write', args: { path: `${name}.txt`, content: `${content}\n` } },
		{ text: content },
	],
})

const chip = (page) => page.getByRole('button', { name: /^Diff scope:/ })
const files = (page) => page.locator('.changes-review [data-file-section]')
const file = (page, path) => files(page).and(page.locator(`[data-path="${path}"]`))
const conversation = (page, index) => page.locator('.conversation-tab').nth(index)

async function choose(page, name) {
	await chip(page).click({ timeout: T })
	await page.getByRole('menuitemradio', { name, exact: true }).click({ timeout: T })
}

async function compareMenu(page) {
	// A popup closed by the step before leaves with an animation and stays in the page until it is done; a
	// search box on its way out is not the submenu this call opens, so it waits for every menu to be gone.
	await expect(page.getByRole('menu')).toHaveCount(0, { timeout: T })
	await chip(page).click({ timeout: T })
	const item = page.getByRole('menuitem', { name: /^Compare against/ })
	const search = page.getByRole('textbox', { name: 'Search branches and commits' })
	await expect(item).toBeVisible({ timeout: T })
	// The submenu opens from a highlighted item, and on a loaded machine the first ArrowRight can land before
	// the menu has highlighted it. The key is sent again only while the item says its submenu is closed: a
	// second key on a submenu that is still opening would move focus out of it and close it.
	await expect(async () => {
		if ((await item.getAttribute('aria-expanded')) !== 'true') {
			await item.focus()
			await item.press('ArrowRight')
		}
		await expect(search).toBeVisible({ timeout: 5000 })
	}).toPass({ timeout: T })
}

async function resize(world, width) {
	await world.app.evaluate(({ BrowserWindow }, width) => {
		BrowserWindow.getAllWindows().forEach((win) => win.setSize(width, 820))
	}, width)
	await expect.poll(() => world.page.evaluate(() => window.outerWidth)).toBe(width)
	// The pane lays itself out again on the next frames; a menu opened before they ran would be closed by it.
	await world.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

test('Changes isolates conversation edits and restores the review after switching and restarting', { timeout: 280_000 }, async () => {
	const world = await createWorld({
		files: { 'alpha.txt': 'original alpha\n', 'beta.txt': 'original beta\n' },
		rules: [changeRule('alpha', 'Captured alpha'), changeRule('beta', 'Captured beta')],
		seed: ({ project }) => {
			git(project, 'init', '-q', '-b', 'main')
			git(project, 'config', 'user.name', 'Fixture')
			git(project, 'config', 'user.email', 'fixture@example.invalid')
			git(project, 'config', 'commit.gpgsign', 'false')
			git(project, 'add', '--', 'alpha.txt', 'beta.txt', 'namzu.config.json')
			git(project, 'commit', '-qm', 'Başlangıç 🧪 初')
			git(project, 'branch', 'topic')
		},
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		await resize(world, 1480)
		const { page } = world
		await write(world, 'alpha', 'Captured alpha')
		await page.getByRole('button', { name: 'New conversation tab' }).click()
		await write(world, 'beta', 'Captured beta')
		await conversation(page, 0).click()
		await expect(page.getByText('Captured alpha', { exact: true }).first()).toBeVisible({ timeout: T })
		// With edits of its own, the Changes button opens on them; the folder's other changes are one choice away.
		await page.locator('[data-pane-button="changes"]').click()
		await expect(chip(page)).toHaveAccessibleName('Diff scope: Conversation edits', { timeout: T })
		await expect(files(page)).toHaveCount(1, { timeout: T })
		await choose(page, 'Uncommitted changes')
		await expect(files(page)).toHaveCount(2, { timeout: T })
		await choose(page, 'Conversation edits')
		await expect(files(page)).toHaveCount(1)
		const alpha = file(page, 'alpha.txt')
		await expect(alpha).toContainText('Captured alpha')

		git(world.project, 'add', '--', 'alpha.txt')
		git(world.project, 'commit', '-qm', 'Değişiklik 🛠 世界')
		await expect(alpha).toContainText('Captured alpha')
		await choose(page, 'Uncommitted changes')
		await expect(file(page, 'beta.txt')).toBeVisible()
		// The reply's change row is gone. The top bar's Changes button closes the pane and opens it again on the
		// conversation's edits, whatever was looked at before, and the patch captured for the reply is still there
		// after the commit.
		await expect(chip(page)).toHaveAccessibleName('Diff scope: HEAD → working tree')
		const toggle = page.locator('[data-pane-button="changes"]')
		await toggle.click()
		await expect(chip(page)).toHaveCount(0)
		await toggle.click()
		await expect(chip(page)).toHaveAccessibleName('Diff scope: Conversation edits')
		await expect(alpha).toContainText('Captured alpha')
		await expect(alpha.locator('.changes-file-toggle')).toHaveAttribute('aria-expanded', 'true')

		for (const width of [900, 1480]) {
			await resize(world, width)
			await compareMenu(page)
			const rows = page.getByRole('menuitemradio', { name: /Başlangıç|Değişiklik/ })
			await expect(rows).toHaveCount(2, { timeout: T })
			const columns = await rows.evaluateAll((items) => items.map((item) => ({
				label: item.querySelector('.changes-menu-text').getBoundingClientRect().left,
				hint: item.querySelector('.changes-menu-hint').getBoundingClientRect().right,
			})))
			assert.ok(Math.abs(columns[0].label - columns[1].label) < 1)
			assert.ok(Math.abs(columns[0].hint - columns[1].hint) < 1)
			await page.keyboard.press('Escape')
			await page.keyboard.press('Escape')
		}

		await compareMenu(page)
		await page.getByRole('menuitemradio', { name: 'topic', exact: true }).click()
		await expect(chip(page)).toHaveAccessibleName('Diff scope: topic → working tree')
		await alpha.locator('.changes-file-toggle').click()
		await expect(alpha.locator('.changes-file-toggle')).toHaveAttribute('aria-expanded', 'false')
		await conversation(page, 1).click()
		await expect(page.getByText('Captured beta', { exact: true }).first()).toBeVisible()
		await conversation(page, 0).click()
		await expect(chip(page)).toHaveAccessibleName('Diff scope: topic → working tree')
		await expect(alpha.locator('.changes-file-toggle')).toHaveAttribute('aria-expanded', 'false')
		await relaunch(world)
		await expect(chip(world.page)).toHaveAccessibleName('Diff scope: topic → working tree', { timeout: T })
		await expect(file(world.page, 'alpha.txt').locator('.changes-file-toggle'))
			.toHaveAttribute('aria-expanded', 'false', { timeout: T })
		failed = false
	} finally {
		await dispose(world, { failed })
	}
})
