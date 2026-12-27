// What a person opened in a reply stays theirs, in the real app: a finished read and edit opened
// while the reply still runs, a running command's box, the output a stopped command keeps, and all of
// it again after the person has been to another conversation and back. Each step waits for what it
// shows; nothing is timed against the clock. The command sleeps until the flow presses Stop.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && node --test e2e/opened-steps.test.mjs
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWorld, dispose, expect, launch, openProject, send } from './harness.mjs'

const T = 60_000
const rows = Array.from({ length: 20 }, (_, index) => `row ${index + 1}`).join('\n')

/** A runtime that is already there, so the engine fetches none while the flow runs. */
function standInPython() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-e2e-python-'))
	mkdirSync(join(root, 'python', 'bin'), { recursive: true })
	writeFileSync(join(root, 'python', 'bin', 'python3'), '#!/bin/sh\necho 3.12.14\n')
	chmodSync(join(root, 'python', 'bin', 'python3'), 0o755)
	writeFileSync(
		join(root, 'runtime.json'),
		JSON.stringify({
			schema: 1,
			runtimeVersion: '1.0.0',
			pythonVersion: '3.12.14',
			platform: `${process.platform}-${process.arch}`,
			interpreter: 'python/bin/python3',
			packages: [],
		}),
	)
	return root
}

const card = (w) => w.page.getByRole('region', { name: 'Permission to act' })
const allow = async (w, about) => {
	await expect(card(w)).toContainText(about, { timeout: T })
	await card(w).getByRole('button', { name: 'Allow once', exact: true }).click()
}

test('opened steps stay as the person left them, and a stopped command keeps its output', { timeout: 240_000 }, async () => {
	const python = standInPython()
	const world = await createWorld({
		env: { NAMZU_PYTHON_RUNTIME: python },
		files: { 'notes.txt': `${rows}\n` },
		rules: [
			{
				match: /change the notes/i,
				steps: [
					{ tool: 'read', args: (messages) => ({ path: 'notes.txt', offset: 8, limit: 5, _: messages.length }) },
					{ tool: 'edit', args: { path: 'notes.txt', old_string: 'row 10\n', new_string: 'ten\n' } },
					{
						tool: 'bash',
						args: { command: 'echo first words; echo last words; sleep 600', description: 'Build the long report' },
					},
					{ text: 'Done.' },
				],
			},
		],
	})
	let failed = true
	try {
		await launch(world)
		await openProject(world)
		const { page } = world
		await send(world, 'Please change the notes')
		await allow(world, 'notes.txt')

		const running = page.locator('.tool.tool-kind-command[data-tool-state="running"]')
		await expect(running).toBeVisible({ timeout: T })
		const read = page.locator('.tool.tool-kind-read')
		const edit = page.locator('.tool.tool-kind-edit')
		const readBox = read.locator('[data-step-box="read"]')
		const diffBox = edit.locator('[data-step-box="diff"]')

		// Opened while the reply runs: the lines read, at their own numbers, and the changed lines.
		await read.locator('.tool-code-cover').click()
		await expect(readBox.locator('.approval-row-line')).toHaveText(['8', '9', '10', '11', '12'], { timeout: T })
		await edit.locator('.tool-code-cover').click()
		await expect(diffBox.locator('[data-kind="remove"] .approval-row-text')).toHaveText('Removed: row 10', { timeout: T })
		await expect(diffBox.locator('[data-kind="add"] .approval-row-text')).toHaveText('Added: ten')
		assert.equal(readFileSync(join(world.project, 'notes.txt'), 'utf8'), `${rows}\n`.replace('row 10\n', 'ten\n'))

		await running.locator('.tool-trigger').first().click()
		const box = running.locator('[data-shell-cell]')
		await expect(box.getByLabel('Command output')).toContainText('last words', { timeout: T })
		await expect(box.locator('[data-command-input]')).toContainText('sleep 600')

		await page.getByRole('button', { name: 'Stop reply' }).click()
		await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0, { timeout: T })

		// The reply has ended: what was open is open, and the command still has what it printed.
		const stopped = page.locator('.tool.tool-kind-command')
		const asLeft = async () => {
			await expect(readBox).toBeVisible({ timeout: T })
			await expect(diffBox).toBeVisible({ timeout: T })
			await expect(stopped.locator('[data-command-input]')).toContainText('sleep 600', { timeout: T })
			// The engine puts the printed lines into the stopped call's answer, under the command.
			await expect(stopped.locator('.tool-content')).toContainText('first words')
			await expect(stopped.locator('.tool-content')).toContainText('last words')
			await expect(stopped).toContainText('Stopped while running. It may have finished.')
		}
		await asLeft()

		await page.getByRole('button', { name: 'New conversation', exact: true }).first().click()
		await expect(diffBox).toHaveCount(0, { timeout: T })
		await page.getByRole('button', { name: 'Go back', exact: true }).click()
		await asLeft()

		assert.deepEqual(world.faults ?? [], [], 'the renderer raised no uncaught errors')
		failed = false
	} finally {
		await dispose(world, { failed })
		rmSync(python, { recursive: true, force: true })
	}
})
