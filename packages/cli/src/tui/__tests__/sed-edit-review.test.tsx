/**
 * A `sed -i` of plain substitutions is shown as the change it makes to each file, worked out
 * in JavaScript from the files as they are now. The command line, the question and the answers
 * are the same as without it; anything the reader does not fully understand shows the line alone.
 */

import { render } from 'ink-testing-library'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { PermissionOverlay } from '../PermissionOverlay.js'
import type { PermissionToolCall } from '../agent.js'
import { buildPermissionReview, buildPermissionSummary } from '../permission-review.js'
import { sedPreviewLines, sedReviewLines } from '../sed-review.js'
import { renderToScreen } from './support/screen.js'

// The commands below are GNU `sed`. The preview reads a command in the dialect of the machine
// it would run on, and a Mac's `sed -i` takes the next word as a suffix, so say which machine.
const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
beforeAll(() => {
	Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
})
afterAll(() => {
	Object.defineProperty(process, 'platform', platform)
})

const CWD = '/work/app'
const files: Record<string, string> = {
	'src/a.ts': 'import { foo } from "./x"\nconst foo2 = foo()\nexport default foo\n',
	'src/b.ts': 'nothing to see\n',
	'big.txt': `${Array.from({ length: 30 }, (_, i) => `foo ${i}`).join('\n')}\n`,
}
const readText = (path: string) => files[path]

const shell = (command: string): PermissionToolCall => ({
	id: 's',
	name: 'bash',
	input: { command },
	isDestructive: false,
})
function summaryOf(call: PermissionToolCall, withReader = true) {
	const review = buildPermissionReview([call])
	if (!review.ok) throw new Error('fixture must be representable')
	return {
		review: review.text,
		summary: buildPermissionSummary(review.text, {
			cwd: CWD,
			...(withReader ? { readText } : {}),
		}),
	}
}

it('shows the changed lines per file under the command, before and after', () => {
	const { summary } = summaryOf(shell("sed -i 's/foo/bar/g' src/a.ts src/b.ts"))
	const lines = summary.text.split('\n').map((line) => line.replace(/^ {3}/, ''))
	expect(lines).toContain("$ sed -i 's/foo/bar/g' src/a.ts src/b.ts")
	expect(lines).toContain('src/a.ts · 3 lines change')
	expect(lines).toContain('- 1: import { foo } from "./x"')
	expect(lines).toContain('+ 1: import { bar } from "./x"')
	expect(lines).toContain('- 3: export default foo')
	expect(lines).toContain('+ 3: export default bar')
	expect(lines).toContain('src/b.ts · no line matches')
	expect(summary.text).toContain(
		'Preview of the changes, worked out from the files as they are now:',
	)
	expect(summary.complete).toBe(true)
})

it('leaves a leading cd to the working folder out and still shows the change', () => {
	const { summary } = summaryOf(shell("cd /work/app && sed -i 's/foo/bar/' src/a.ts"))
	expect(summary.text).toContain('+ 1: import { bar } from "./x"')
	expect(summary.text).not.toContain('cd /work/app')
})

it('counts the changed lines it does not show', () => {
	const { summary } = summaryOf(shell("sed -i 's/foo/bar/' big.txt"))
	expect(summary.text).toContain('big.txt · 30 lines change')
	expect(summary.text).toContain('… 20 more changed lines')
	expect(summary.text).toContain('+ 10: bar 9')
	expect(summary.text).not.toContain('+ 11: bar 10')
})

it('says a copy is kept when the command keeps one', () => {
	const { summary } = summaryOf(shell("sed -i.bak 's/foo/bar/' src/a.ts"))
	expect(summary.text).toContain('copy named with .bak added')
})

it.each([
	['a missing file', "sed -i 's/foo/bar/' src/none.ts"],
	['a glob', "sed -i 's/foo/bar/' src/*.ts"],
	['an address', "sed -i '1s/foo/bar/' src/a.ts"],
	['a pipe', "sed -i 's/foo/bar/' src/a.ts | cat"],
	['a second command', "sed -i 's/foo/bar/' src/a.ts && ls"],
	['a variable', 'sed -i "s/foo/$X/" src/a.ts'],
	['a pattern it cannot translate exactly', "sed -i -E 's/foo|bar/x/' src/a.ts"],
	['printing only', "sed -n 's/foo/bar/p' src/a.ts"],
	['no -i', "sed 's/foo/bar/' src/a.ts"],
	['another program', "perl -pi -e 's/foo/bar/' src/a.ts"],
])('shows the command line alone for %s', (_name, command) => {
	const { summary } = summaryOf(shell(command))
	expect(summary.text).not.toContain('Preview of the changes')
	expect(summary.text).toContain(`$ ${command}`)
})

it('shows the command line alone when the screen cannot read files', () => {
	const { summary } = summaryOf(shell("sed -i 's/foo/bar/' src/a.ts"), false)
	expect(summary.text).not.toContain('Preview of the changes')
})

it('spells out a control character a file line carries', () => {
	const lines = sedReviewLines("sed -i 's/a/b/' f", () => 'a \u001b[31mred\u001b[0m\n')
	expect(lines.join('\n')).not.toContain('\u001b')
	expect(lines.join('\n')).toContain('\\u{001b}')
})

it('words one changed line and one more line in the singular', () => {
	const lines = sedPreviewLines({
		files: [
			{
				path: 'f',
				changedLines: 1,
				rows: [{ kind: 'remove', line: 1, text: 'a' }],
				moreLines: 1,
			},
		],
	})
	expect(lines).toContain('f · 1 line changes')
	expect(lines).toContain('… 1 more changed line')
})

it('draws the box with the rows coloured as a change and the question unchanged', async () => {
	const call = shell("sed -i 's/foo/bar/g' src/a.ts src/b.ts")
	const { review, summary } = summaryOf(call)
	const screen = await renderToScreen(
		<PermissionOverlay
			toolCalls={[call]}
			review={review}
			summary={summary}
			detailsOpen={false}
			columns={90}
			rows={30}
			cwd={CWD}
		/>,
		{ cols: 90, rows: 30 },
	)
	try {
		await screen.waitForRender()
		const text = screen.viewport().join('\n')
		expect(text).toContain("$ sed -i 's/foo/bar/g' src/a.ts src/b.ts")
		expect(text).toContain('src/a.ts · 3 lines change')
		expect(text).toContain('- 1: import { foo } from "./x"')
		expect(text).toContain('+ 1: import { bar } from "./x"')
		expect(text).toContain('src/b.ts · no line matches')
		expect(text).toContain('Do you want to proceed?')
	} finally {
		await screen.unmount()
	}
})

it('is the same box as before for a command it does not read', () => {
	const call = shell('npm test')
	const { summary } = summaryOf(call)
	const view = render(
		<PermissionOverlay
			toolCalls={[call]}
			review={JSON.stringify({ calls: [] })}
			summary={summary}
			detailsOpen={false}
			columns={90}
			rows={24}
			cwd={CWD}
		/>,
	)
	try {
		const frame = view.lastFrame() ?? ''
		expect(frame).toContain('$ npm test')
		expect(frame).not.toContain('Preview of the changes')
	} finally {
		view.unmount()
	}
})
