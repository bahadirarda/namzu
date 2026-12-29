/**
 * What a person reads when they open a step: a running or stopped command, a note, a fetched page,
 * search hits, a running helper, the tasks and the plan. Drawn as static markup, where a shut panel
 * is left out, so what is found here is what is on screen.
 */
import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { ActivityActionsContext, DisclosureContext } from './activity-actions.js'
import { planHeading } from './decision-model.js'
import { outputCards, sharedFilesOf } from './output-card-model.js'
import { PlanBox } from './plan-row-view.js'
import { StepPictures } from './step-pictures.js'
import { ToolBodyView } from './tool-output-view.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'
import { ToolTranscriptRow } from './tool-transcript-row.js'
import { workDisclosureKey } from './workspace-presentation.js'

afterEach(() => vi.unstubAllGlobals())

const plain = (html: string) => html.replace(/<[^>]+>/g, '')
const times = (html: string, words: string) => html.split(words).length - 1

function begin(): ThreadState {
	return applyEvent(applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' }), {
		kind: 'state',
		sessionId: 's',
		running: true,
		queued: [],
	})
}

function send(
	thread: ThreadState,
	title: string,
	update: Record<string, unknown>,
	extra: Record<string, unknown> = {},
): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		...extra,
		update: { kind: 'tool_call', toolCallId: 'c', title, ...update },
	} as never)
}

/** One call, asked and then answered. */
function call(
	title: string,
	asked: Record<string, unknown>,
	status: 'completed' | 'failed',
	answered: Record<string, unknown>,
	facts?: Record<string, unknown>,
): ThreadState {
	const pending = send(begin(), title, { status: 'pending', view: asked })
	return send(pending, title, { status, view: answered, ...(facts ? { facts } : {}) })
}

const openKey = workDisclosureKey(1, 'step:tool-1:c') as string

/** The row as drawn, with what the person chose for it, if anything. */
function row(thread: ThreadState, choice?: boolean, actions: Record<string, unknown> = {}): string {
	return renderToStaticMarkup(
		createElement(
			ActivityActionsContext.Provider,
			{ value: actions as never },
			createElement(
				DisclosureContext.Provider,
				{
					value: {
						choices: choice === undefined ? {} : { [openKey]: choice },
						choose: () => {},
					},
				},
				createElement(ToolTranscriptRow, { thread, id: '1:c' }),
			),
		),
	)
}

const printed = {
	sequence: 3,
	stdout: { lines: ['first line', 'second line'], omitted: 0 },
	stderr: { lines: ['a warning'], omitted: 0 },
}

function command(shell?: 'powershell'): ThreadState {
	return send(begin(), 'bash', {
		status: 'pending',
		view: { kind: 'terminal', command: 'make all', output: '' },
		...(shell ? { facts: { kind: 'command', command: 'make all', shell } } : {}),
	})
}

const printing = (thread: ThreadState) =>
	send(thread, 'bash', {
		status: 'pending',
		view: { kind: 'terminal', command: 'make all', output: '' },
		progress: { output: printed },
	})

describe('a running command', () => {
	it('opens to the command and what it has printed, with nothing said twice', () => {
		const html = row(printing(command()), true)
		expect(html).toContain('data-command-input')
		expect(plain(html)).toContain('$ make all')
		expect(plain(html)).toContain('first line\nsecond line\na warning')
		expect(html).not.toContain('(No output)')
		expect(times(html, 'data-command-input')).toBe(1)
	})

	it('opens to the command before it has printed anything, and does not call that no output', () => {
		const html = row(command(), true)
		expect(plain(html)).toContain('$ make all')
		expect(html).not.toContain('(No output)')
	})

	it('keeps the prompt of the shell it runs in', () => {
		expect(plain(row(command('powershell'), true))).toContain('PS&gt; make all')
	})
})

describe('a command the person stopped', () => {
	const stopped = () =>
		send(
			printing(command()),
			'bash',
			{ status: 'failed', view: { kind: 'terminal', command: 'make all', output: '' } },
			{ stopAsked: true },
		)

	it('keeps what it had printed, under its command, and says it may have finished', () => {
		const html = row(stopped(), true)
		expect(plain(html)).toContain('$ make all')
		expect(plain(html)).toContain('first line\nsecond line\na warning')
		expect(plain(html)).toContain('Stopped while running. It may have finished.')
	})

	it('keeps its command above the answer where the answer brought the printed lines', () => {
		// The engine puts what a cancelled command had printed into its answer, which has no command.
		const answered = send(
			printing(command()),
			'bash',
			{
				status: 'failed',
				view: { kind: 'terminal', output: 'first line\nsecond line\nThe call was cancelled.' },
			},
			{ stopAsked: true },
		)
		const html = row(answered, true)
		expect(plain(html)).toContain('$ make all')
		expect(times(plain(html), 'first line')).toBe(1)
		expect(times(html, 'data-command-input')).toBe(1)
		expect(times(html, 'aria-label="Copy command"')).toBe(1)
		expect(row(answered, false)).not.toContain('first line')
	})

	it('offers one way to copy the command, shut or open', () => {
		expect(times(row(stopped(), false), 'aria-label="Copy command"')).toBe(1)
		expect(times(row(stopped(), true), 'aria-label="Copy command"')).toBe(1)
	})
})

const saveAsked = { kind: 'generic', presentation: 'activity', label: 'Save a note: "Build"' }
const answer = (label: string) => ({ kind: 'generic', label })

describe('a note kept for later', () => {
	const note = { kind: 'memory', note: 'Use **pnpm** here.' }
	const refused = {
		kind: 'memory',
		note: 'Use **pnpm** here.',
		error: 'A note with this name already exists.',
	}
	const saved = () => call('save_memory', saveAsked, 'completed', answer('Memory saved: m1'), note)
	const notSaved = () =>
		call(
			'save_memory',
			saveAsked,
			'failed',
			answer('Error: A memory named "x" already exists. Read it with read_memory.'),
			refused,
		)

	it('is shut when saved and opens to the words as formatted text', () => {
		expect(row(saved())).not.toContain('pnpm')
		expect(row(saved(), true)).toContain('<strong>pnpm</strong>')
	})

	it('starts open when it was not saved, with why in a person’s words', () => {
		const html = row(notSaved())
		expect(html).toContain('<strong>pnpm</strong>')
		expect(plain(html)).toContain('A note with this name already exists.')
		expect(html).not.toContain('read_memory')
	})

	it('stays as the person left it, shut or open', () => {
		expect(row(notSaved(), false)).not.toContain('pnpm')
		expect(row(saved(), true)).toContain('pnpm')
	})

	it('does not offer the project’s notes for one that was not saved', () => {
		const actions = { sessionId: 's' }
		expect(row(notSaved(), undefined, actions)).not.toContain('>Open<')
	})

	it('has nothing to show for a call that was refused before it ran', () => {
		const declined = call('save_memory', saveAsked, 'failed', {
			kind: 'generic',
			label: 'Declined',
			declined: 'No',
		})
		expect(toolTranscriptPresentation(declined, '1:c')?.kept).toBeUndefined()
	})
})

describe('a fetched page', () => {
	const asked = { kind: 'generic', label: 'https://example.test/docs' }
	const answered = (output: string) => ({ kind: 'terminal', output })
	const body = (thread: ThreadState) => {
		const found = toolTranscriptPresentation(thread, '1:c')?.body
		if (found?.kind !== 'page') throw new Error(`no page: ${JSON.stringify(found)}`)
		return renderToStaticMarkup(createElement(ToolBodyView, { body: found }))
	}

	it('links the address the page was read from, above its formatted text', () => {
		vi.stubGlobal('window', { namzu: { openExternal: vi.fn() } })
		const html = body(
			call('web_fetch', asked, 'completed', answered('# Title\n\nWords.'), {
				kind: 'page',
				url: 'https://example.test/docs/',
			}),
		)
		expect(html).toContain('href="https://example.test/docs/"')
		expect(html).toContain('<h1>Title</h1>')
	})

	it('shows the asked address as plain words where no page was read', () => {
		vi.stubGlobal('window', { namzu: { openExternal: vi.fn() } })
		const html = body(call('web_fetch', asked, 'completed', answered('The server answered 404.')))
		expect(html).not.toContain('<a ')
		expect(html).not.toContain('href=')
		expect(plain(html)).toContain('https://example.test/docs')
		expect(plain(html)).toContain('The server answered 404.')
	})

	it('draws markup in the page as words, never as elements', () => {
		const html = body(
			call(
				'web_fetch',
				asked,
				'completed',
				answered('<img src="https://example.test/track"> <script>alert(1)</script>'),
			),
		)
		expect(html).not.toContain('<img')
		expect(html).not.toContain('<script')
		expect(html).toContain('&lt;script&gt;')
	})
})

describe('search hits', () => {
	const entries = [
		{ path: 'a.ts', line: 3, text: 'one' },
		{ path: 'b.ts', line: 9, text: 'two' },
		{ path: 'a.ts', line: 7, text: 'three' },
	]
	const draw = (body: Record<string, unknown>) =>
		renderToStaticMarkup(
			createElement(
				ActivityActionsContext.Provider,
				{ value: { onOpenChangedFile: () => {} } as never },
				createElement(ToolBodyView, {
					body: body as ComponentProps<typeof ToolBodyView>['body'],
				}),
			),
		)

	it('stand under their file, each file named once with how many it has', () => {
		const html = draw({ kind: 'matches', entries })
		expect(times(html, '>a.ts</button>')).toBe(1)
		expect(times(html, '>b.ts</button>')).toBe(1)
		expect(html).toContain('class="tool-match-count">2<')
		expect(html.indexOf('three')).toBeLessThan(html.indexOf('>b.ts<'))
		expect(html).not.toContain('Showing')
	})

	it('say how many of how many are shown, and count no file from a part', () => {
		const html = draw({ kind: 'matches', entries, total: 1200 })
		expect(plain(html)).toContain('Showing 3 of 1,200.')
		expect(html).not.toContain('tool-match-count')
	})
})

describe('a helper at work', () => {
	const helper = () =>
		send(begin(), 'agent', {
			status: 'pending',
			view: { kind: 'generic', label: 'Look around' },
			facts: { kind: 'delegate', description: 'Look around' },
		})
	const live = (running: boolean, waiting?: 'connection') => ({
		delegation: {
			open: () => {},
			stop: async () => {},
			live: new Map([
				[
					'tool:c',
					{
						sessionId: 'child',
						status: running ? 'running' : 'completed',
						running,
						latestTool: 'web_search',
						toolCalls: 4,
						...(waiting ? { waiting } : {}),
					},
				],
			]),
		},
	})

	it('says the last tool it started and how many, only while it runs', () => {
		const running = row(helper(), undefined, live(true))
		expect(running).toContain('class="tool-delegate-step"')
		expect(plain(running)).toContain('· 4')
		expect(row(helper(), undefined, live(false))).not.toContain('tool-delegate-step')
	})

	it('says it waits for the network, in the place of the step, and does not read as failed', () => {
		const waiting = row(helper(), undefined, live(true, 'connection'))
		expect(plain(waiting)).toContain('Waiting for the network')
		expect(plain(waiting)).not.toContain('· 4')
		expect(waiting).toContain('data-tool-state="running"')
		// An ended helper no longer waits, whatever its last reading said.
		expect(plain(row(helper(), undefined, live(false, 'connection')))).not.toContain(
			'Waiting for the network',
		)
	})
})

describe('pictures under a shut line', () => {
	const entries = (count: number) => {
		let thread = begin()
		for (let index = 0; index < count; index++)
			thread = applyEvent(thread, {
				kind: 'update',
				sessionId: 's',
				projectId: 'p',
				update: {
					kind: 'tool_call',
					toolCallId: `p${index}`,
					title: 'read',
					status: 'completed',
					view: { kind: 'generic', label: `p${index}.png` },
					attachments: [{ index: 0, mimeType: 'image/png' }],
				},
			} as never)
		return thread
	}
	const strip = (thread: ThreadState) => {
		vi.stubGlobal('window', { namzu: { readToolImage: vi.fn() } })
		return renderToStaticMarkup(
			createElement(
				ActivityActionsContext.Provider,
				{ value: { sessionId: 's' } as never },
				createElement(StepPictures, { thread, entries: thread.timeline }),
			),
		)
	}
	const more = (html: string) =>
		[...html.matchAll(/class="(step-pictures-(?:wide|narrow))"><div[^>]*><span[^>]*>(\+\d+)/g)].map(
			(found) => [found[1], found[2]],
		)

	it('draws the last three and counts the earlier ones, for a wide and a narrow window', () => {
		const html = strip(entries(5))
		expect(times(html, 'class="tool-image-attachment"')).toBe(5)
		expect(more(html)).toEqual([
			['step-pictures-wide', '+2'],
			['step-pictures-narrow', '+4'],
		])
	})

	it('counts nothing when all of them are drawn', () => {
		expect(more(strip(entries(1)))).toEqual([])
	})

	it('draws nothing for steps that made no picture', () => {
		expect(strip(begin())).toBe('')
	})
})

describe('a generated picture', () => {
	const made = (files: { callId: string; path: string }[]) => {
		let thread = begin()
		for (const { callId, path } of files)
			thread = applyEvent(thread, {
				kind: 'update',
				sessionId: 's',
				projectId: 'p',
				update: {
					kind: 'tool_call',
					toolCallId: callId,
					title: 'generate_image',
					status: 'completed',
					view: { kind: 'generic', label: 'done' },
					facts: {
						kind: 'shared',
						files: [{ path }],
						generatedImage: { prompt: 'a fox' },
					},
				},
			} as never)
		const shared = sharedFilesOf(thread, [1])
		return { shared, names: outputCards(1, shared, new Map()).map((card) => card.name) }
	}

	it('is named for a person where its file is named by the call, and keeps its path', () => {
		const { shared, names } = made([{ callId: 'call_A', path: '/s/call_A.png' }])
		expect(names).toEqual(['Generated image.png'])
		expect(shared[0]?.path).toBe('/s/call_A.png')
	})

	it('is numbered where the reply made more than one', () => {
		expect(
			made([
				{ callId: 'call.A', path: '/s/call_A.png' },
				{ callId: 'call_B', path: '/s/call_B-2.webp' },
			]).names,
		).toEqual(['Generated image 1.png', 'Generated image 2.webp'])
	})

	it('keeps a name somebody gave it', () => {
		expect(made([{ callId: 'call_A', path: '/s/fox-logo.png' }]).names).toEqual(['fox-logo.png'])
	})
})

describe('the tasks', () => {
	const tasks = Array.from({ length: 9 }, (_, index) => ({
		taskId: `t${index}`,
		subject: `Task ${index}`,
		status: 'pending' as const,
		blockedBy: [],
	}))
	const box = (choices: Record<string, boolean>) =>
		renderToStaticMarkup(
			createElement(
				DisclosureContext.Provider,
				{ value: { choices, choose: () => {} } },
				createElement(PlanBox, { tasks, moreKey: 'k' }),
			),
		)

	it('stay all shown once the person asked for the rest', () => {
		expect(box({})).toContain('+3 more')
		expect(box({})).not.toContain('Task 8')
		const all = box({ k: true })
		expect(all).toContain('Task 8')
		expect(all).not.toContain('more<')
	})
})

describe('a plan’s name', () => {
	it.each([
		['# Move the store\n\nwords', 'Move the store'],
		['Some words first.\n\n## The **plan** for `auth` ##\n', 'The plan for auth'],
		['Move the store\n==============\n', 'Move the store'],
		['```sh\n# install\n```\n\n# Real name', 'Real name'],
		['~~~~\n# no\n~~~\n# still no\n~~~~\n# yes', 'yes'],
		['**Summary**\n\n# Name', 'Name'],
		['- item\n---\n', undefined],
		['No heading at all.\n\n---\n\nMore.', undefined],
		['# [Linked](https://example.test) name', 'Linked name'],
	])('%j is %j', (plan, name) => {
		expect(planHeading(plan)).toBe(name)
	})
})
