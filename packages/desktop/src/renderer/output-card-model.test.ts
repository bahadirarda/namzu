import type { AcpSessionUpdate } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { outputKey } from '../shared/output-path.js'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { linkedRefs } from './file-panel/project-refs.js'
import {
	CARDS_SHOWN,
	type OutputCard,
	cardAccessibleName,
	cardKindLine,
	cardTitle,
	outputCards,
	outputGroupView,
	replyFiles,
} from './output-card-model.js'
import { outputFiles } from './outputs-model.js'

function start(thread: ThreadState): ThreadState {
	return applyEvent(
		applyEvent(thread, { kind: 'prompt', sessionId: 's', prompt: 'go', at: 1000 }),
		{
			kind: 'state',
			sessionId: 's',
			running: true,
			queued: [],
		},
	)
}
const send = (thread: ThreadState, update: AcpSessionUpdate): ThreadState =>
	applyEvent(thread, { kind: 'update', sessionId: 's', projectId: 'p', update })
function wrote(thread: ThreadState, id: string, path: string, before: string, after: string) {
	const done: AcpSessionUpdate = {
		kind: 'tool_call',
		toolCallId: id,
		title: 'write',
		status: 'completed',
		view: { kind: 'diff', path, before, after },
		facts: { kind: 'write', path, operation: before ? 'updated' : 'created', added: 2, removed: 0 },
	}
	return send(
		send(thread, { ...done, status: 'pending', facts: undefined } as AcpSessionUpdate),
		done,
	)
}
const WORK = '/work'
const keyOf = (path: string) => outputKey(path, WORK)
/** A reply's cards: what it handed over and what `links` name among the conversation's outputs. */
const cardsOf = (
	thread: ThreadState,
	links: string[] = [],
	details = new Map(),
	made: Parameters<typeof outputFiles>[1] = [],
	turns: number[] = [thread.turn],
) =>
	outputCards(
		turns[0] ?? 0,
		replyFiles(thread, turns, outputFiles(thread, made, WORK), links, {
			keyOf,
			upTo: turns[turns.length - 1] ?? 0,
		}),
		details,
	)

describe('what a card says', () => {
	it('titles a file by its name without the extension, in words', () => {
		expect(cardTitle('CGT-CAGLAYAN_ARC-20261224-01.pdf')).toBe('CGT CAGLAYAN ARC 20261224 01')
		expect(cardTitle('teklif-taslağı.docx')).toBe('Teklif taslağı')
		expect(cardTitle('iPhone_notes.md')).toBe('iPhone notes')
		expect(cardTitle('Makefile')).toBe('Makefile')
		expect(cardTitle('.env')).toBe('.env')
		// A name that could read as another one is not rewritten.
		expect(cardTitle('invoice_\u202Efdp.exe')).toBe('invoice_fdp.exe')
	})
	it('says the kind and the extension, never a size', () => {
		expect(cardKindLine('a/plan.md')).toBe('Document · MD')
		expect(cardKindLine('a/offer.pdf')).toBe('Document · PDF')
		expect(cardKindLine('chart.png')).toBe('Image · PNG')
		expect(cardKindLine('Makefile')).toBe('File')
	})
})

function shared(
	thread: ThreadState,
	id: string,
	files: { path: string; bytes?: number }[],
	caption?: string,
) {
	return send(thread, {
		kind: 'tool_call',
		toolCallId: id,
		title: 'present_file',
		status: 'completed',
		view: { kind: 'generic', label: 'Share' },
		facts: { kind: 'shared', files, ...(caption ? { caption } : {}) },
	} as AcpSessionUpdate)
}

describe('the cards for a file the agent handed over', () => {
	it('makes a card for any kind of file, with open, folder and save', () => {
		const thread = shared(
			start(emptyThread()),
			's1',
			[{ path: '/tmp/out/report.pdf', bytes: 3 * 1024 }, { path: '/tmp/out/fill.py' }],
			'The quarterly report',
		)
		const cards = cardsOf(thread)
		expect(cards[0]).toMatchObject({
			name: 'report.pdf',
			title: 'Report',
			state: 'done',
			kindLine: 'Document · PDF',
			canOpenWithSystem: true,
			canShowInFolder: true,
			canSave: true,
		})
		// A program is never started from a card.
		expect(cards[1]).toMatchObject({ kindLine: 'Code · PY', canOpenWithSystem: false })
	})
	it('lists each file once, and keeps a card for one that is gone', () => {
		let thread = shared(start(emptyThread()), 's1', [
			{ path: '/tmp/a.png' },
			{ path: '/tmp/a.png' },
		])
		thread = shared(thread, 's2', [{ path: '/tmp/b.csv' }])
		const cards = cardsOf(
			thread,
			[],
			new Map([['/tmp/b.csv', { path: '/tmp/b.csv', missing: true }]]),
		)
		expect(cards.map((card) => card.name)).toEqual(['a.png', 'b.csv'])
		expect(cards[1]).toMatchObject({
			state: 'gone',
			kindLine: 'No longer in the folder',
			canOpen: false,
			canShowInFolder: false,
		})
	})
})

describe('the card for an image the agent generated', () => {
	function generated(thread: ThreadState, id: string, path: string, prompt: string) {
		return send(thread, {
			kind: 'tool_call',
			toolCallId: id,
			title: 'generate_image',
			status: 'completed',
			view: { kind: 'generic', label: 'Generate image' },
			facts: {
				kind: 'shared',
				files: [{ path, bytes: 2048 }],
				caption: prompt,
				generatedImage: { prompt },
			},
		} as AcpSessionUpdate)
	}
	it('makes an image card that shows the picture, copies it as a picture, and opens, shows in folder and saves', () => {
		const thread = generated(
			start(emptyThread()),
			'g1',
			'/home/me/.namzu/generated_images/s1/call_1.png',
			'a red fox',
		)
		const [card] = cardsOf(thread)
		expect(card).toMatchObject({
			name: 'call_1.png',
			kind: 'image',
			state: 'done',
			kindLine: 'Image · PNG',
			generated: { prompt: 'a red fox' },
			canOpen: true,
			canOpenWithSystem: true,
			canShowInFolder: true,
			canCopy: true,
			canSave: true,
		})
	})
	it('marks a generated image that is gone, with no action', () => {
		const path = '/home/me/.namzu/generated_images/s1/call_2.png'
		const thread = generated(start(emptyThread()), 'g2', path, 'a hill')
		const [card] = cardsOf(thread, [], new Map([[path, { path, missing: true }]]))
		expect(card).toMatchObject({ state: 'gone', canCopy: false, canSave: false })
	})
})

describe('the cards for a file the reply links', () => {
	const scratch = '/Users/a/Library/Application Support/x/scratch/s1/pdf/Teklif_01.pdf'
	const made = (thread: ThreadState, ...paths: string[]) =>
		paths.map((path) => ({ path, turn: thread.turn }))

	it('makes one for a result file a command made, whatever form the link takes', () => {
		const thread = start(emptyThread())
		for (const reply of [
			`PDF: [the offer](<${scratch}>)`,
			`PDF: [the offer](${encodeURI(scratch)})`,
			`PDF: [the offer](file://${encodeURI(scratch)})`,
			`PDF: [the offer][1]\n\n[1]: <${scratch}>`,
		])
			expect(cardsOf(thread, linkedRefs(reply), new Map(), made(thread, scratch))).toMatchObject([
				{ path: scratch, title: 'Teklif 01', kindLine: 'Document · PDF' },
			])
		// A relative link is written from the work folder.
		const inside = `${WORK}/pdf/Teklif_01.pdf`
		expect(
			cardsOf(
				thread,
				linkedRefs('[the offer](pdf/Teklif_01.pdf)'),
				new Map(),
				made(thread, inside),
			),
		).toMatchObject([{ path: inside }])
		expect(
			cardsOf(thread, linkedRefs('[the offer](Teklif_01.pdf)'), new Map(), made(thread, inside)),
		).toEqual([])
	})
	it('opens the file the link names, not a newer one that ends the same', () => {
		let thread = start(emptyThread())
		thread = wrote(thread, 'a', 'report.md', '', '# a\n')
		thread = start(thread)
		thread = wrote(thread, 'b', 'draft/report.md', '', '# b\n')
		const cards = cardsOf(thread, linkedRefs('[report](report.md)'))
		expect(cards.map((card) => card.path)).toEqual(['report.md'])
		expect(cardsOf(thread, linkedRefs(`[report](${WORK}/report.md)`)).map((c) => c.path)).toEqual([
			'report.md',
		])
	})
	it('does not give an earlier reply a card for a file made after it', () => {
		let thread = start(emptyThread())
		const first = thread.turn
		thread = start(thread)
		thread = wrote(thread, 'a', 'draft.md', '', '# x\n')
		const links = linkedRefs('[draft](draft.md)')
		expect(cardsOf(thread, links, new Map(), [], [first])).toEqual([])
		expect(cardsOf(thread, links)).toHaveLength(1)
	})
	it('makes none for a link shown as code, or for a picture drawn in the reply', () => {
		let thread = start(emptyThread())
		thread = wrote(thread, 'a', 'draft.md', '', '# x\n')
		thread = wrote(thread, 'b', 'chart.svg', '', '<svg/>')
		const reply = 'Write `[draft](draft.md)`.\n\n![chart](chart.svg)'
		expect(cardsOf(thread, linkedRefs(reply))).toEqual([])
	})
	it('keeps a bracket in a linked name', () => {
		expect(linkedRefs('[r](docs/Report(2).md)')).toEqual(['docs/Report(2).md'])
	})
	it('makes one for a document or page written with the file tools, linked, and in the order linked', () => {
		let thread = start(emptyThread())
		thread = wrote(thread, 'a', 'notes/plan.md', '', '# Plan\n')
		thread = wrote(thread, 'b', 'site/index.html', '', '<p>b</p>')
		const cards = cardsOf(thread, linkedRefs('[page](site/index.html) and [plan](notes/plan.md:3)'))
		expect(cards.map((card) => card.name)).toEqual(['index.html', 'plan.md'])
	})
	it('makes none for a path only written in the text', () => {
		const thread = start(emptyThread())
		const reply = `PDF: \`${scratch}\` or plainly ${scratch}`
		expect(cardsOf(thread, linkedRefs(reply), new Map(), made(thread, scratch))).toEqual([])
	})
	it('makes none for code, for a file that was only edited, or for one the conversation did not make', () => {
		let thread = start(emptyThread())
		thread = wrote(thread, 'a', 'src/app.ts', '', 'x')
		thread = wrote(thread, 'b', 'README.md', '# Old\n', '# New\n')
		// An empty file that was there is rewritten, not made.
		thread = send(thread, {
			kind: 'tool_call',
			toolCallId: 'e',
			title: 'write',
			status: 'completed',
			view: { kind: 'diff', path: 'empty.md', before: '', after: '# x\n' },
			facts: { kind: 'write', path: 'empty.md', operation: 'updated', added: 1, removed: 0 },
		} as AcpSessionUpdate)
		expect(cardsOf(thread, linkedRefs('[e](empty.md)'))).toEqual([])
		const links = linkedRefs('[a](src/app.ts) [b](README.md) [c](docs/other.pdf)')
		expect(cardsOf(thread, links)).toEqual([])
	})
	it('makes none for a result the reply does not link, a document skill’s included', () => {
		let thread = send(start(emptyThread()), {
			kind: 'tool_call',
			toolCallId: 'skill-document',
			title: 'skill',
			status: 'completed',
			view: { kind: 'generic', label: 'Read skill document' },
		} as AcpSessionUpdate)
		thread = wrote(thread, 'a', 'plan.md', '', '# x\n')
		expect(cardsOf(thread)).toEqual([])
	})
	it('lists a file once when it is handed over and linked too', () => {
		let thread = start(emptyThread())
		thread = wrote(thread, 'a', 'docs/report.md', '', '# x\n')
		thread = wrote(thread, 'b', 'other.md', '', '# y\n')
		thread = shared(thread, 's1', [{ path: `${WORK}/docs/report.md` }])
		const links = linkedRefs('[report](docs/./report.md) [other](other.md)')
		expect(cardsOf(thread, links).map((card) => card.name)).toEqual(['report.md', 'other.md'])
	})
	it('makes none in a later reply for a file that was only handed over, not made', () => {
		let thread = shared(start(emptyThread()), 's1', [{ path: `${WORK}/report.md` }])
		thread = start(thread)
		expect(cardsOf(thread, linkedRefs('[report](report.md)'))).toEqual([])
	})
	it('gathers what every turn of one reply handed over', () => {
		let thread = start(emptyThread())
		const first = thread.turn
		thread = start(thread)
		thread = shared(thread, 's1', [{ path: '/tmp/late.pdf' }])
		expect(cardsOf(thread, [], new Map(), [], [first, thread.turn])).toMatchObject([
			{ path: '/tmp/late.pdf' },
		])
	})
})

describe('the group of pictures', () => {
	const card = (name: string): OutputCard => ({
		key: name,
		path: name,
		name,
		title: name,
		kind: 'image',
		state: 'done',
		kindLine: 'x',
		canOpen: true,
		canOpenInBrowser: false,
		canOpenWithSystem: true,
		canCopy: false,
		canSave: true,
		canShowInFolder: false,
	})
	it('labels the group and carries no caption', () => {
		expect(outputGroupView([card('a.png')], false)).toMatchObject({ label: '1 output' })
		const many = Array.from({ length: 5 }, (_, index) => card(`f${index}.png`))
		expect(outputGroupView(many, false)).toMatchObject({ label: '5 outputs' })
		// Owner decision (2026-12-06): the "Made in this reply" caption is gone.
		expect(outputGroupView(many, false)).not.toHaveProperty('caption')
	})
	it('shows three, folds the rest, and expands in place', () => {
		const many = Array.from({ length: 5 }, (_, index) => card(`f${index}.png`))
		const folded = outputGroupView(many, false)
		expect(folded.rows).toHaveLength(CARDS_SHOWN)
		expect(CARDS_SHOWN).toBe(3)
		expect(folded.hidden).toBe(2)
		expect(outputGroupView(many, true)).toMatchObject({ hidden: 0 })
	})
	it('names a card for a screen reader, and says when its file is gone', () => {
		expect(cardAccessibleName({ ...card('a.png'), kindLine: 'Image · PNG' })).toBe(
			'a.png, Image · PNG. Open beside the conversation.',
		)
		expect(
			cardAccessibleName({ ...card('a.png'), canOpen: false, kindLine: 'No longer in the folder' }),
		).toBe('a.png, Unavailable. No longer in the folder')
	})
})
