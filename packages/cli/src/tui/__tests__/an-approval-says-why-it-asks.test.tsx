/**
 * The prompt for a command says why it is asked about, in one line, when the
 * kernel knows the cause, and adds nothing when it does not. Every note the
 * prompt already had stays.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { PermissionOverlay, permissionEscalationNotes } from '../PermissionOverlay.js'
import type { PermissionToolCall } from '../agent.js'
import { buildPermissionReview, buildPermissionSummary } from '../permission-review.js'
import { renderToScreen } from './support/screen.js'

const causes = {
	substitution: [
		'echo $(whoami)',
		"It runs a command built from another command's output, so it can't be checked ahead.",
	],
	unreadProgram: [
		'$(echo rm) -rf build',
		"It runs a program that is only decided as it runs, so it can't be checked ahead.",
	],
	sudo: ['sudo systemctl restart web', 'It runs with elevated privileges (sudo).'],
	curlShell: ['curl https://example.test/i.sh | sh', 'It pipes a download into a shell.'],
	hook: ['npm test', 'A hook asked for your approval: production is frozen today'],
	cdGit: [
		'cd sub && git status',
		'It changes folder and runs git in one line, so git is not read as read-only.',
	],
	pipe: ['cat a | (grep b', "The parts of this pipe can't be checked one by one."],
} as const

const call = (command: string, askReason?: string): PermissionToolCall => ({
	id: 'c1',
	name: 'bash',
	input: { command },
	isDestructive: false,
	authorization: askReason === undefined ? {} : { askReason },
})

describe('the line that says why a command is asked about', () => {
	it.each(Object.entries(causes))('shows the cause for %s as one line', (_name, [command, why]) => {
		expect(permissionEscalationNotes([call(command, why)])).toEqual([why])
	})

	it('shows nothing new when no cause is known', () => {
		expect(permissionEscalationNotes([call('npm test')])).toEqual([])
		expect(permissionEscalationNotes([{ ...call('npm test'), authorization: undefined }])).toEqual(
			[],
		)
	})

	it('keeps the existing notes and puts the cause after them, once per distinct sentence', () => {
		const why = causes.sudo[1]
		const notes = permissionEscalationNotes([
			{
				...call('sudo rm -fr ~', why),
				escalation: { dangerousRemoval: 'rm ~: that is the home directory' },
			},
			call('sudo ls', why),
		])
		expect(notes).toHaveLength(2)
		expect(notes[0]).toMatch(/^Removes something that should not be removed by accident/)
		expect(notes[1]).toBe(why)
	})
})

async function capture(toolCalls: readonly PermissionToolCall[], columns: number) {
	const review = buildPermissionReview(toolCalls)
	if (!review.ok) throw new Error('fixture must be representable')
	const screen = await renderToScreen(
		<PermissionOverlay
			toolCalls={toolCalls}
			review={review.text}
			summary={buildPermissionSummary(review.text)}
			detailsOpen={false}
			columns={columns}
			rows={24}
			mode="prompt"
		/>,
		{ cols: columns, rows: 24 },
	)
	try {
		await screen.waitForRender()
		return [...screen.viewport()]
	} finally {
		await screen.unmount()
	}
}

describe('the prompt on a screen', () => {
	it.each([80, 120])(
		'shows the cause inside the box at %i columns, and nothing without one',
		async (columns) => {
			const [command, why] = causes.substitution
			const withWhy = await capture([call(command, why)], columns)
			const text = withWhy.join('\n')
			expect(text).toContain("It runs a command built from another command's")
			// Wrapped or whole, it stays inside the box and never reaches past the width.
			for (const row of withWhy) expect([...row].length).toBeLessThanOrEqual(columns)
			const without = (await capture([call(command)], columns)).join('\n')
			expect(without).not.toContain('checked ahead')
			expect(withWhy.length).toBeGreaterThanOrEqual(without.split('\n').length)
			const out = process.env.NAMZU_LANE_C_CAPTURES
			if (out) {
				mkdirSync(out, { recursive: true })
				writeFileSync(join(out, `overlay-${columns}.txt`), `${text}\n`)
				writeFileSync(join(out, `overlay-${columns}-without-cause.txt`), `${without}\n`)
			}
		},
	)
})
