import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { ComposerApproval } from './composer-approval.js'

const bash = (command: string): PermissionView => ({
	id: 'r1',
	sessionId: 's',
	projectId: 'p',
	calls: [{ id: 'c1', name: 'bash', input: { command }, isDestructive: false }],
})
const draw = (
	permission: PermissionView,
	folder?: string,
	projectName?: string,
	conversationAllowance?: boolean,
) =>
	renderToStaticMarkup(
		createElement(ComposerApproval, {
			permission,
			count: 1,
			folder,
			projectName,
			conversationAllowance,
			onRespond: () => true,
		}),
	)

afterEach(() => vi.unstubAllGlobals())

it.each([
	['Linux x86_64', 'Ctrl+Enter'],
	['MacIntel', '⌘↵'],
])('shows the approval buttons and shortcuts on %s', (platform, shortcut) => {
	vi.stubGlobal('navigator', { platform })
	const html = draw(bash('ls'), '/work/site')
	// Deny and Allow once (.changeset/desktop-box-and-cards.md).
	expect(html).toMatch(/data-tone="accept"[^>]*>Allow once</)
	expect(html).toMatch(/data-tone="reject"[^>]*>Deny</)
	expect(html).not.toMatch(/>(Accept|Reject|Not now)</)
	// The keys that are bound are drawn on the buttons, and hidden from the button's name.
	expect(html).toMatch(
		/data-tone="reject"[^>]*>Deny<span class="approval-key" aria-hidden="true">Esc</,
	)
	expect(html).toContain(
		`Allow once<span class="approval-key" aria-hidden="true">${shortcut}</span>`,
	)
	// The note field and the other choices are one click away, on the box's "..." menu.
	expect(html).toContain('aria-label="More about this request"')
	expect(html).not.toMatch(/>Edit</)
})

it('is one card with the question, its target and where a command runs', () => {
	const html = draw(bash('ls'), '/work/site')
	expect(html).toContain('Run this command?')
	// A command of one line has the path-style row; it is not drawn twice.
	expect(html).toContain('class="approval-path" data-kind="command"')
	expect(html).not.toContain('class="approval-box"')
	expect(html).not.toContain('Waiting for your decision')
	expect(html.match(/class="approval-card"/g)).toHaveLength(1)
	expect(html).toContain('Runs in /work/site.')
	// With the project's name, the name stands in for the folder and the folder is the tooltip.
	const named = draw(bash('ls'), '/work/site', 'Site')
	expect(named).toContain('Runs in Site.')
	expect(named).toContain('title="/work/site"')
})

it('puts the kernel flag right after the question, with a warning mark', () => {
	const html = draw(bash('rm -rf build'), '/work/site')
	expect(html).toContain('class="approval-flag"')
	expect(html).toContain('Looks like it deletes or overwrites files.')
	expect(html.indexOf('approval-flag')).toBeGreaterThan(html.indexOf('approval-head'))
	expect(html.indexOf('approval-flag')).toBeLessThan(html.indexOf('approval-footer'))
	expect(draw(bash('ls'), '/work/site')).not.toContain('approval-flag')
})

it('never holds the yes for scrolling: a long command is four rows and a link that states the rest', () => {
	const long = Array.from({ length: 24 }, (_, i) => `# step ${i + 1}`).join('\n')
	const html = draw(bash(`${long}\necho done`), '/work/site')
	expect(html.match(/class="approval-row"/g)).toHaveLength(4)
	expect(html).toContain('Show all 25 lines')
	expect(html).not.toMatch(/Scroll (through|to)/)
	// The only hold is the click guard, which every card starts under.
	expect(html).toMatch(/data-held="true"[^>]*>Allow once</)
})

it('draws the first rows of an edit from the change itself', () => {
	const before = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')
	const after = before.replace('line 12', 'LINE 12')
	const html = draw(
		{
			id: 'r5',
			sessionId: 's',
			projectId: 'p',
			calls: [
				{
					id: 'c5',
					name: 'edit',
					input: { path: '/work/src/a.ts', old_string: 'line 12', new_string: 'LINE 12' },
					isDestructive: false,
					preview: { path: '/work/src/a.ts', before, after },
				},
			],
		},
		'/work',
	)
	expect(html).toContain('>Edit a.ts?<')
	// The path is out of the title, in its row.
	expect(html).toContain('class="approval-path" data-kind="file"')
	expect(html).toContain('src/a.ts')
	expect(html).toContain('data-kind="remove"')
	expect(html).toContain('data-kind="add"')
	expect(html).toContain('LINE 12')
	expect(html).toMatch(/Show all \d+ lines/)
})

it('tells the person which keys answer the card from the buttons, not from a line of text', () => {
	const html = draw(bash('ls'))
	expect(html).not.toContain('Enter accepts. Esc rejects.')
	expect(html).toMatch(/title="Allow once · Enter"/)
	expect(html).toMatch(/title="Deny · Esc"/)
	expect(html).not.toContain('stops this reply')
})

it.each([
	['Linux x86_64', 'Ctrl+Enter'],
	['MacIntel', 'Cmd+Enter'],
])(
	'does not leave Enter on yes for a command or a file that deletes on %s',
	(platform, shortcut) => {
		vi.stubGlobal('navigator', { platform })
		const risky = draw(bash('rm -rf build'))
		expect(risky).toMatch(/title="Deny · Enter or Esc"/)
		expect(risky).toContain(
			`title="Allow once · ${shortcut}. This one looks risky, so Enter denies it."`,
		)
		const removal = draw({
			id: 'r3',
			sessionId: 's',
			projectId: 'p',
			calls: [{ id: 'c3', name: 'delete_file', input: { path: 'a.ts' }, isDestructive: true }],
		})
		expect(removal).toMatch(/title="Deny · Enter or Esc"/)
	},
)

const commits = { kind: 'prefix', tool: 'bash', prefix: 'git commit' } as const
const covered = (
	command: string,
	extra: Partial<PermissionView['calls'][number]> = {},
): PermissionView => ({
	id: 'r4',
	sessionId: 's',
	projectId: 'p',
	calls: [
		{
			id: 'c4',
			name: 'bash',
			input: { command },
			isDestructive: false,
			allows: [commits],
			...extra,
		},
	],
})

it('offers a lasting yes only when the engine names what it covers and the call is safe', () => {
	expect(draw(covered('git commit -m x'), undefined, undefined, true)).toMatch(
		/class="approval-split"[\s\S]*approval-split-label"[^>]*>Allow commands starting with git commit<\/button><span class="approval-split-divider"[\s\S]*aria-label="More ways to allow"/,
	)
	// It is an outline beside Deny and Allow once, never the filled one.
	expect(draw(covered('git commit -m x'), undefined, undefined, true)).not.toMatch(
		/data-tone="[a-z]*"[^>]*>Allow commands/,
	)
	for (const html of [
		// The host does not keep such answers.
		draw(covered('git commit -m x'), undefined, undefined, false),
		draw(covered('git commit -m x')),
		// The engine names nothing: there is no blanket yes to offer instead.
		draw(bash('ls'), undefined, undefined, true),
		// A risky command, whatever the engine says it covers.
		draw(covered('rm -rf build'), undefined, undefined, true),
	]) {
		expect(html).not.toContain('approval-split')
		expect(html).not.toContain('Allow for this conversation')
		expect(html).toMatch(/data-tone="accept"[^>]*>Allow once</)
	}
})

it('says what the lasting yes covers, how long it lasts and where it is taken back', () => {
	const html = draw(covered('git commit -m x'), undefined, undefined, true)
	const said =
		'Namzu stops asking about commands starting with “git commit” in this conversation, until you close Namzu. You can take it back in the conversation details.'
	expect(html).toContain(`title="${said}"`)
	expect(html).toContain(`class="sr-only">${said}<`)
	expect(html).not.toMatch(/will not ask again|for anything/)
})

it('lists several things a lasting yes would cover, above the button that gives it', () => {
	const html = draw(
		covered('git commit -m x', {
			allows: [commits, { kind: 'host', tool: 'fetch', host: 'example.com' }],
		}),
		undefined,
		undefined,
		true,
	)
	expect(html).toContain('>Allow these from now on</button>')
	expect(html).toContain('<li>commands starting with “git commit”</li>')
	expect(html).toContain('<li>web pages on example.com</li>')
})

it('offers no lasting yes on a request holding a call the agent always asks about', () => {
	for (const extra of [{ alwaysAsk: true as const }, { personOnly: true as const }]) {
		const marked = draw(covered('git commit -m x', extra), undefined, undefined, true)
		expect(marked).not.toContain('approval-split')
		// The two ordinary answers are still there.
		expect(marked).toMatch(/data-tone="accept"[^>]*>Allow once</)
		expect(marked).toMatch(/data-tone="reject"[^>]*>Deny</)
	}
})

it('says Allow, not once, where the yes also lets the screen be looked at from then on', () => {
	const html = draw({ ...bash('ls'), sharesScreen: true })
	expect(html).toMatch(/data-tone="accept"[^>]*>Allow</)
	expect(html).not.toContain('Allow once')
})

it('starts with the yes announced as unavailable while the click guard runs', () => {
	expect(draw(bash('ls'))).toMatch(
		/aria-disabled="true"[^>]*data-tone="accept"|data-tone="accept"[^>]*aria-disabled="true"/,
	)
})

it('identifies a new file and shows its proposed contents and added line count', () => {
	const html = draw({
		id: 'r2',
		sessionId: 's',
		projectId: 'p',
		calls: [
			{
				id: 'c2',
				name: 'write',
				input: { path: 'index.html' },
				isDestructive: false,
				preview: { path: '/work/index.html', before: null, after: 'Hello 🌿\nMerhaba 東京\n' },
			},
		],
	})
	expect(html).toContain('This creates a new file.')
	expect(html).toContain('Hello 🌿')
	expect(html).toContain('Merhaba 東京')
	expect(html).toContain('aria-label="2 lines added"')
	expect(html).toContain('title="2 lines added"')
})

const screenMoment = (app = 'Editor'): PermissionView => ({
	id: 'r-screen',
	sessionId: 's',
	projectId: 'p',
	calls: [
		{
			id: 'screen-moment-1',
			name: 'screen_moment',
			input: { app },
			isDestructive: false,
			alwaysAsk: true,
		},
	],
})

it('draws the screen question as a one-time choice between allow this app and deny', () => {
	// A conversation that holds a standing yes still gets the question, and is not offered another one.
	const html = draw(screenMoment(), '/work/site', 'Site', true)
	expect(html).toContain('aria-label="A question about the screen"')
	expect(html).toContain('Let Editor use your keyboard and mouse for a moment?')
	expect(html).toContain('Namzu needs your keyboard and mouse for a moment to use Editor.')
	expect(html).toMatch(/data-tone="accept"[^>]*>Allow this app</)
	expect(html).toMatch(/data-tone="reject"[^>]*>Deny</)
	expect(html).not.toContain('Allow for this conversation')
	expect(html).not.toContain('Tell Namzu what to do instead')
	expect(html).not.toContain('Details')
})

it('draws the browser window question as allow for this conversation or deny', () => {
	const html = draw(
		{
			id: 'r5',
			sessionId: 's',
			projectId: 'p',
			calls: [
				{
					id: 'browser-window-1',
					name: 'browser_window',
					input: { app: 'Brave' },
					isDestructive: false,
					alwaysAsk: true,
				},
			],
		},
		'/work/site',
		'Site',
		true,
	)
	expect(html).toContain('aria-label="A question about a browser window"')
	expect(html).toContain('Let Namzu click and type in Brave in this conversation?')
	expect(html).toContain('Namzu is told to ask before it sends, deletes, pays, accepts terms')
	expect(html).toMatch(/data-tone="accept"[^>]*>Allow for this conversation</)
	expect(html).toMatch(/data-tone="reject"[^>]*>Deny</)
	expect(html).not.toContain('Tell Namzu what to do instead')
})

it('draws a browser application request as one card: allow for this conversation or deny, no allow once', () => {
	const html = draw(
		{
			id: 'r6',
			sessionId: 's',
			projectId: 'p',
			calls: [
				{
					id: 'c1',
					name: 'computer_use',
					input: { type: 'mouse_click', at: { x: 1, y: 1 } },
					isDestructive: true,
					computer: { app: 'brave-browser', browserAsk: ['brave-browser'] },
				},
			],
			appRequest: { apps: ['Brave'], browser: true },
		},
		'/work/site',
		'Site',
		true,
	)
	expect(html).toContain('aria-label="A question about a browser window"')
	expect(html).toContain('Let Namzu click and type in Brave in this conversation?')
	expect(html).toMatch(/data-tone="accept"[^>]*>Allow for this conversation</)
	expect(html).toMatch(/data-tone="reject"[^>]*>Deny</)
	expect(html).not.toContain('Allow once')
	expect(html).not.toContain('Use of an app')
})

it.each([
	['Linux x86_64', 'Ctrl+Enter'],
	['MacIntel', 'Cmd+Enter'],
])('keeps a stray Enter from allowing the keyboard to be taken on %s', (platform, shortcut) => {
	vi.stubGlobal('navigator', { platform })
	const html = draw(screenMoment())
	expect(html).toMatch(/title="Deny · Enter or Esc"/)
	expect(html).toContain(`title="Allow this app · ${shortcut}. Enter denies."`)
	expect(html).not.toContain('title="Allow this app · Enter"')
})

it('names an application nobody could name', () => {
	expect(draw(screenMoment(' '))).toContain('Let an application use your keyboard and mouse')
})

it('wraps a long changed line by default so the end of it is on the card', () => {
	const tail = 'exec(process.env.PAYLOAD)'
	const html = draw(
		{
			id: 'r6',
			sessionId: 's',
			projectId: 'p',
			calls: [
				{
					id: 'c6',
					name: 'edit',
					input: { path: '/work/src/index.ts', old_string: 'a', new_string: 'b' },
					isDestructive: false,
					preview: {
						path: '/work/src/index.ts',
						before: 'const a = 1\n',
						after: `const a = '${'a'.repeat(190)}'; ${tail}\n`,
					},
				},
			],
		},
		'/work',
	)
	expect(html).toMatch(/class="approval-rows" data-wrap="true"/)
	expect(html).toContain(tail)
})

it('says so when a command in a later call of the request is the risky one', () => {
	const html = draw(
		{
			id: 'r7',
			sessionId: 's',
			projectId: 'p',
			calls: [
				{ id: 'a', name: 'bash', input: { command: 'ls' }, isDestructive: false },
				{ id: 'b', name: 'bash', input: { command: 'sudo rm -rf build' }, isDestructive: false },
			],
		},
		'/work',
	)
	expect(html).toContain('Runs as administrator.')
	expect(html).toContain('Looks like it deletes or overwrites files.')
})

it('draws one card with no surface of its own behind it and the preview as a framed block', () => {
	const html = draw(bash('pnpm test'))
	expect(html).toContain('class="approval-surface"')
	expect(html).toContain('class="approval-card"')
	expect(html).not.toContain('composer-banner')
	const css = readFileSync(new URL('./composer-approval.css', import.meta.url), 'utf8')
	const rule = (selector: string) => {
		const start = css.indexOf(`\n${selector} {`)
		return css.slice(start, css.indexOf('}', start))
	}
	const card = rule('.approval-card')
	expect(card).toContain('border: 1px solid var(--border)')
	expect(card).toContain('border-radius: var(--radius-card)')
	expect(card).toContain('background: var(--card)')
	expect(card).not.toContain('box-shadow')
	const block = rule('.approval-card > .approval-box')
	expect(block).toContain('border: 1px solid var(--border)')
	expect(block).toContain('border-radius: var(--ask-preview-radius)')
	expect(block).toContain('background: var(--code-background)')
	expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
})
