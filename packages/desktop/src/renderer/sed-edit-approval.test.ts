import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { buildApprovalCard } from './approval-card-model.js'
import { ComposerApproval } from './composer-approval.js'

const sedEdit = {
	files: [
		{
			path: 'src/a.ts',
			changedLines: 2,
			rows: [
				{ kind: 'remove' as const, line: 2, text: 'const foo = 1' },
				{ kind: 'add' as const, line: 2, text: 'const bar = 1' },
			],
		},
		{ path: 'src/b.ts', changedLines: 0, rows: [] },
		{
			path: 'src/c.ts',
			changedLines: 12,
			rows: [
				{ kind: 'remove' as const, line: 1, text: 'foo' },
				{ kind: 'add' as const, line: 1, text: 'bar' },
			],
			moreLines: 11,
		},
	],
	backupSuffix: '.bak',
}
const permission = (withPreview: boolean): PermissionView => ({
	id: 'r',
	sessionId: 's',
	projectId: 'p',
	calls: [
		{
			id: 'c',
			name: 'bash',
			input: { command: "sed -i.bak 's/foo/bar/g' src/a.ts src/b.ts src/c.ts" },
			isDestructive: false,
			...(withPreview ? { sedEdit } : {}),
		},
	],
})
const draw = (view: PermissionView) =>
	renderToStaticMarkup(
		createElement(ComposerApproval, { permission: view, count: 1, onRespond: () => true }),
	)

it('carries the preview on the card and leaves the question as it was', () => {
	const card = buildApprovalCard(permission(true))
	expect(card.kind).toBe('command')
	expect(card.title).toBe('Run this command?')
	expect(card.command).toContain('sed -i.bak')
	expect(card.sedEdit).toEqual(sedEdit)
	expect(buildApprovalCard(permission(false)).sedEdit).toBeUndefined()
})

it('draws each file with its count and its changed rows under the command', () => {
	const html = draw(permission(true))
	expect(html).toContain('data-testid="approval-sed"')
	expect(html).toContain('The command itself runs as written')
	expect(html).toContain('src/a.ts')
	expect(html).toContain('2 lines change')
	expect(html).toContain('No line matches')
	expect(html).toContain('12 lines change')
	expect(html).toContain('11 more changed lines not shown.')
	expect(html).toContain('data-kind="remove"')
	expect(html).toContain('const bar = 1')
	expect(html).toContain('named with .bak added')
	// The command is still the thing that is asked about.
	expect(html).toContain('Run this command?')
	expect(html).toMatch(/data-tone="accept"/)
})

it('draws no preview for a command without one', () => {
	const html = draw(permission(false))
	expect(html).not.toContain('approval-sed')
	expect(html).toContain('Run this command?')
})
