/**
 * Pictures in a terminal that draws them: who gets any of the protocol at all,
 * what is drawn where the conversation and the draft name a picture, and that
 * what was sent to the terminal is taken back.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageAttachment } from '@namzu/sdk'
import { Box, Text } from 'ink'
import { render } from 'ink-testing-library'
import { useState } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { Composer, type ComposerProps } from '../Composer.js'
import { type Screen, renderToScreen } from '../__tests__/support/screen.js'
import { FullscreenTranscript } from '../fullscreen/FullscreenTranscript.js'
import { createLayoutCache, layoutTranscript } from '../fullscreen/layout.js'
import type { PointerReport } from '../fullscreen/mouse-wheel.js'
import { extractRows } from '../fullscreen/selection.js'
import { generatedImageRows } from '../generated-image-rows.js'
import { EMPTY_GROUP, classifyCall, foldOp, groupText } from '../read-search-group.js'
import type { TranscriptMessage } from '../types.js'
import { useReadSearchGroup } from '../useReadSearchGroup.js'
import { fitCells } from './fit.js'
import { deleteSequence, placeholderLine, transmitSequence, withoutPictures } from './kitty.js'
import { pictureFile } from './source.js'
import { PictureStore, resendPictures, setPictureOutput } from './store.js'
import { picturesSupported } from './support.js'
import { pictureToggle } from './transcript-rows.js'

// Whole colour, as such a terminal has it: a picture is named by the colour of its placeholders.
vi.hoisted(() => {
	process.env.COLORTERM = 'truecolor'
	process.env.FORCE_COLOR = '3'
})
// The image library is left out here: a PNG then goes as it is, with no thread to wait for.
vi.mock('../../integrations/clipboard/image-fit.js', async (original) => ({
	...(await original<typeof import('../../integrations/clipboard/image-fit.js')>()),
	loadSharp: async () => null,
}))

const PLACEHOLDER = '\u{10EEEE}'
const ESC = String.fromCharCode(27)
const TRANSMIT = new RegExp(`${ESC}_Ga=T,U=1,f=100,t=d,i=(\\d+),c=(\\d+),r=(\\d+),q=2`, 'g')
const DELETE = new RegExp(`${ESC}_Ga=d,d=I,i=(\\d+),q=2`, 'g')
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Only the header a size is read from: nothing here decodes it. */
function png(width: number, height: number): Buffer {
	const bytes = Buffer.alloc(33)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
	bytes.writeUInt32BE(13, 8)
	bytes.write('IHDR', 12, 'latin1')
	bytes.writeUInt32BE(width, 16)
	bytes.writeUInt32BE(height, 20)
	return bytes
}

let folder: string
let shot: string
beforeAll(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-pictures-'))
	shot = join(folder, 'shot.png')
	writeFileSync(shot, png(800, 640))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const sent = (text: string, path: string): TranscriptMessage => ({
	id: 'u1',
	role: 'user',
	content: text,
	attachments: [{ marker: '[Image #1]', size: '33 B', path }],
})

function laid(message: TranscriptMessage, pictures: boolean, enlarged?: ReadonlySet<string>) {
	return layoutTranscript([message], null, undefined, 60, createLayoutCache(), {
		click: true,
		open: new Set(),
		pictures,
		...(enlarged ? { enlarged } : {}),
	}).rows
}

describe('which terminal is sent pictures', () => {
	const at = (env: NodeJS.ProcessEnv, more: { isTTY?: boolean; hosted?: boolean } = {}) =>
		picturesSupported({ env, isTTY: true, hosted: false, ...more })

	it('is one that draws them in the text', () => {
		expect(at({ TERM: 'xterm-kitty' })).toBe(true)
		expect(at({ TERM: 'xterm-ghostty' })).toBe(true)
		expect(at({ TERM: 'xterm-kitty', NAMZU_IMAGE_THUMBNAILS: '1' })).toBe(true)
	})

	it('is no other, and none of these under a multiplexer, a host, a pipe or without colour', () => {
		expect(at({ TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' })).toBe(false)
		expect(at({ TERM: 'xterm-256color', TERM_PROGRAM: 'vscode', KITTY_WINDOW_ID: '1' })).toBe(false)
		// A terminal opened by a program inside Ghostty inherits its name, not its pictures.
		expect(at({ TERM: 'xterm-256color', TERM_PROGRAM: 'ghostty', COLORTERM: 'truecolor' })).toBe(
			false,
		)
		for (const extra of [
			{ TMUX: '/tmp/x,1,0' },
			{ STY: '1.tty' },
			{ ZELLIJ: '0' },
			{ NO_COLOR: '1' },
			{ FORCE_COLOR: '1' },
			{ NAMZU_IMAGE_THUMBNAILS: '0' },
			{ CI: '1' },
		])
			expect(at({ TERM: 'xterm-kitty', ...extra })).toBe(false)
		expect(at({ TERM: 'xterm-kitty' }, { hosted: true })).toBe(false)
		expect(at({ TERM: 'xterm-kitty' }, { isTTY: false })).toBe(false)
	})
})

describe('the protocol', () => {
	it('sends a large picture in pieces that say whether more follows', () => {
		const sequence = transmitSequence(7, Buffer.alloc(7000, 1), 10, 4)
		const pieces = sequence.split('\x1b\\').filter(Boolean)
		expect(pieces).toHaveLength(3)
		expect(pieces[0]?.startsWith('\x1b_Ga=T,U=1,f=100,t=d,i=7,c=10,r=4,q=2,m=1;')).toBe(true)
		expect(pieces[1]?.startsWith('\x1b_Gq=2,m=1;')).toBe(true)
		expect(pieces[2]?.startsWith('\x1b_Gq=2,m=0;')).toBe(true)
		const data = pieces.map((piece) => piece.slice(piece.indexOf(';') + 1)).join('')
		expect(Buffer.from(data, 'base64')).toEqual(Buffer.alloc(7000, 1))
		expect(deleteSequence(7)).toBe('\x1b_Ga=d,d=I,i=7,q=2\x1b\\')
	})

	it('is not words to whoever copies the screen it is on', () => {
		const screen = ['a row', `  ${placeholderLine(0, 4)}`, `  ${placeholderLine(1, 4)}`, 'more']
		expect(withoutPictures(screen.join('\n'))).toBe('a row\nmore')
		expect(withoutPictures(`${placeholderLine(2, 2)}  +3`)).toBe('  +3')
	})

	it('keeps a shape inside the box and does not grow a small picture unless asked', () => {
		expect(fitCells({ width: 800, height: 640 }, 48, 6)).toEqual({ cols: 15, rows: 6 })
		expect(fitCells({ width: 2000, height: 200 }, 48, 6)).toEqual({ cols: 48, rows: 3 })
		expect(fitCells({ width: 16, height: 16 }, 48, 6)).toEqual({ cols: 2, rows: 1 })
		expect(fitCells({ width: 16, height: 16 }, 48, 6, true)).toEqual({ cols: 12, rows: 6 })
	})
})

describe('the rows of a conversation', () => {
	it('are what they were where no picture is drawn', () => {
		const plain = { ...sent('look [Image #1]', join(folder, 'none.png')) }
		expect(laid(sent('look [Image #1]', shot), false).map((row) => row.text)).toEqual(
			laid(plain, false).map((row) => row.text),
		)
		expect(laid(sent('look [Image #1]', shot), false).some((row) => row.picture)).toBe(false)
	})

	it('put a picture under the row that names it, which a copy does not take', () => {
		const rows = laid(sent('look [Image #1]', shot), true)
		const named = rows.findIndex((row) => row.text.startsWith('[Image #1]'))
		expect(rows.slice(named + 1).map((row) => row.picture?.line)).toEqual([0, 1, 2, 3, 4, 5])
		expect(rows[named + 1]?.opens).toBe(true)
		const all = extractRows(rows, 56, {
			start: { line: 0, col: 0 },
			end: { line: rows.length - 1, col: 56 },
		})
		expect(all).toBe('look [Image #1]\n[Image #1] · 33 B')
	})

	it('draw it large where it was clicked', () => {
		const rows = laid(sent('x', shot), true, new Set([pictureToggle('u1', 0)]))
		const picture = rows.filter((row) => row.picture)
		expect(picture.length).toBeGreaterThan(6)
		expect(picture[0]?.picture?.cols).toBeGreaterThan(15)
	})

	it('show a generated picture under where it was saved', () => {
		const made = generatedImageRows(`Prompt: a boat\nSaved to: ${shot}`, false) ?? []
		const rows = made.flatMap((row, i) => laid({ ...row, id: `g${i}` }, true))
		// A long path wraps: the picture stands after the whole of it, under its words.
		const first = rows.findIndex((row) => row.picture)
		expect(rows[first - 1]?.text).toContain('shot.png')
		expect(rows[first]?.picture).toMatchObject({ line: 0, indent: 4 })
	})

	it('show the pictures a group of reads looked at, and no other file', () => {
		let state = EMPTY_GROUP
		for (const path of ['shot.png', 'notes.md', 'shot.png']) {
			const op = classifyCall({ toolName: 'read', input: { path }, cwd: folder })
			if (op) state = foldOp(state, op)
		}
		expect(state.pictures).toEqual([shot])
		const rows = laid(
			{ id: 't', role: 'tool', content: groupText(state, false), group: state, glyph: ' ' },
			true,
		)
		expect(rows.filter((row) => row.picture)).toHaveLength(6)
	})

	it('take a picture into the live line only once the read of it ended well', async () => {
		let controls: ReturnType<typeof useReadSearchGroup> | undefined
		let held: readonly TranscriptMessage[] = []
		function Probe() {
			const [messages, setMessages] = useState<readonly TranscriptMessage[]>([])
			controls = useReadSearchGroup(setMessages, () => 'g')
			held = messages
			return <Text>{messages.length}</Text>
		}
		const app = render(<Probe />)
		await tick()
		const op = classifyCall({ toolName: 'view_image', input: { path: shot } })
		if (!op) throw new Error('not a look')
		controls?.start('a', op)
		await tick()
		expect(held[0]?.group?.pictures).toBeUndefined()
		controls?.finish('a', ['Read shot.png'], [shot])
		await tick()
		expect(held[0]?.group?.pictures).toEqual([shot])
		app.unmount()
	})

	it('leave a row alone when its file is gone or is no picture', () => {
		const text = join(folder, 'not.png')
		writeFileSync(text, 'just words, long enough to look at')
		expect(pictureFile(text)).toBeUndefined()
		expect(laid(sent('x', join(folder, 'gone.png')), true).some((row) => row.picture)).toBe(false)
		expect(laid(sent('x', text), true).some((row) => row.picture)).toBe(false)
	})
})

describe('what was sent to the terminal', () => {
	it('is sent once, sent again on request and deleted when let go', async () => {
		const writes: string[] = []
		const store = new PictureStore((sequence) => writes.push(sequence))
		const source = pictureFile(shot)
		if (!source) throw new Error('no picture')
		const small = { source, cols: 15, rows: 6 }
		const large = { source, cols: 50, rows: 20 }
		store.show([small, small])
		await store.settled()
		store.show([small])
		await store.settled()
		expect(writes).toHaveLength(1)
		expect(writes[0]).toContain(`i=${store.idOf(small)},c=15,r=6`)
		resendPictures()
		expect(writes[1]).toBe(writes[0])
		const first = store.idOf(small)
		store.showOnly([large])
		await store.settled()
		expect(writes[2]).toBe(deleteSequence(first))
		const second = store.idOf(large)
		store.release()
		expect(writes.at(-1)).toBe(deleteSequence(second))
		const count = writes.length
		resendPictures()
		expect(writes).toHaveLength(count)
	})
})

describe('pictures after the screen was left', () => {
	it('come back for those on screen at once, and for the others when they are', async () => {
		const writes: string[] = []
		const store = new PictureStore(
			(sequence) => writes.push(sequence),
			async () => Buffer.from('png'),
		)
		const source = pictureFile(shot)
		if (!source) throw new Error('no picture')
		const first = { source, cols: 15, rows: 6 }
		const second = { source, cols: 30, rows: 12 }
		store.show([first])
		await store.settled()
		store.show([second])
		await store.settled()
		writes.length = 0
		resendPictures()
		expect(writes).toHaveLength(1)
		expect(writes[0]).toContain(`i=${store.idOf(second)},`)
		store.show([first])
		expect(writes).toHaveLength(2)
		expect(writes[1]).toContain(`i=${store.idOf(first)},`)
		store.release()
	})
})

describe('a picture that cannot be sent', () => {
	it('is read once, not at every frame', async () => {
		let reads = 0
		const writes: string[] = []
		const store = new PictureStore(
			(sequence) => writes.push(sequence),
			async () => {
				reads += 1
				return undefined
			},
		)
		const source = pictureFile(shot)
		if (!source) throw new Error('no picture')
		const picture = { source, cols: 15, rows: 6 }
		store.show([picture])
		await store.settled()
		store.show([picture])
		await store.settled()
		expect(reads).toBe(1)
		expect(writes).toEqual([])
		store.release()
	})
})

describe('a screen drawn into a mirror', () => {
	it('keeps sending its pictures to the terminal itself', async () => {
		const mirror: string[] = []
		const terminal: string[] = []
		setPictureOutput((sequence) => terminal.push(sequence))
		const store = new PictureStore((sequence) => mirror.push(sequence))
		const source = pictureFile(shot)
		if (!source) throw new Error('no picture')
		store.show([{ source, cols: 15, rows: 6 }])
		await store.settled()
		store.release()
		setPictureOutput(undefined)
		expect(mirror).toEqual([])
		expect(terminal).toHaveLength(2)
	})
})

describe('the same file attached twice', () => {
	it('is made large one picture at a time', () => {
		const message = sent('x', shot)
		const twice = {
			...message,
			attachments: [...(message.attachments ?? []), ...(message.attachments ?? [])],
		}
		const rows = laid(twice, true, new Set([pictureToggle('u1', 1)]))
		const widths = new Set(rows.flatMap((row) => (row.picture ? [row.picture.cols] : [])))
		expect(widths.size).toBe(2)
		expect(rows.find((row) => row.picture)?.picture?.cols).toBe(15)
	})
})

describe('the fullscreen view', () => {
	async function mount(pictures: boolean) {
		const listeners = new Set<(report: PointerReport) => void>()
		const tree = (
			<Box flexDirection="column" height={23} paddingRight={1}>
				<FullscreenTranscript
					messages={[sent('look [Image #1]', shot)]}
					pending={null}
					columns={58}
					maxRows={23}
					keysActive
					homeEndActive
					pictures={pictures}
					control={{ current: null }}
					subscribeWheel={() => () => {}}
					subscribePointer={(listener) => {
						listeners.add(listener)
						return () => void listeners.delete(listener)
					}}
				/>
			</Box>
		)
		const screen: Screen = await renderToScreen(tree, {
			cols: 60,
			rows: 24,
			alternateScreen: true,
			incrementalRendering: true,
		})
		const settle = async () => {
			await screen.waitForRender()
			await tick()
		}
		await settle()
		return {
			screen,
			settle,
			raw: () => screen.writes().join(''),
			pictureRows: () => screen.viewport().filter((row) => row.includes(PLACEHOLDER)),
			click: async (x: number, y: number) => {
				for (const kind of ['press', 'release'] as const)
					for (const listener of listeners) listener({ kind, x, y } as PointerReport)
				await settle()
			},
		}
	}

	it('writes nothing of the protocol where pictures are not drawn', async () => {
		const view = await mount(false)
		expect(view.raw()).not.toContain('\x1b_G')
		expect(view.raw()).not.toContain(PLACEHOLDER)
		await view.screen.unmount()
	})

	it('draws the picture, enlarges it on a click and deletes it when it goes', async () => {
		const view = await mount(true)
		expect(view.pictureRows()).toHaveLength(6)
		const [, id] = [...view.raw().matchAll(TRANSMIT)][0] ?? []
		expect(id).toBeDefined()
		// The placeholders are printed in the colour that names the picture.
		const colour = Number(id)
		expect(view.raw()).toContain(
			`38;2;${colour >> 16};${(colour >> 8) & 255};${colour & 255}m${placeholderLine(0, 15)}`,
		)
		const top = view.screen.viewport().findIndex((row) => row.includes(PLACEHOLDER))
		// Beside the picture there is nothing to open.
		await view.click(40, top + 1)
		expect(view.pictureRows()).toHaveLength(6)
		await view.click(5, top + 1)
		expect(view.pictureRows().length).toBeGreaterThan(6)
		expect([...view.raw().matchAll(TRANSMIT)]).toHaveLength(2)
		const large = view.screen.viewport().findIndex((row) => row.includes(PLACEHOLDER))
		await view.click(5, large + 1)
		expect(view.pictureRows()).toHaveLength(6)
		await view.screen.unmount()
		const deleted = [...view.raw().matchAll(DELETE)].map((match) => match[1])
		expect(deleted.sort()).toEqual(
			[...view.raw().matchAll(TRANSMIT)].map((match) => match[1]).sort(),
		)
	})
})

describe('the draft', () => {
	const attachment = {
		type: 'image',
		mediaType: 'image/png',
		data: png(800, 640).toString('base64'),
	} as MessageAttachment

	async function mount(extra: Partial<ComposerProps> = {}) {
		const app = render(
			<Composer
				onSubmit={() => {}}
				history={[]}
				draftToRestore={{ token: 1, text: '[Image #1] ', attachments: [attachment] }}
				{...extra}
			/>,
		)
		await tick()
		await tick()
		const written = () => app.frames.join('')
		// The picture's own writes go to the same stream: the last frame is the last without them.
		const frame = () => app.frames.filter((chunk) => !chunk.startsWith('\x1b_G')).at(-1) ?? ''
		const press = async (input: string) => {
			app.stdin.write(input)
			await tick()
			await tick()
		}
		return { app, written, frame, press }
	}

	it('previews an attached picture until its chip is deleted', async () => {
		const { app, written, frame, press } = await mount({ pictures: true })
		expect(frame().split(PLACEHOLDER).length - 1).toBe(18)
		const id = [...written().matchAll(TRANSMIT)][0]?.[1]
		expect(id).toBeDefined()
		// Backspace twice: the space, then the chip as one piece.
		await press('\x7f')
		await press('\x7f')
		for (let i = 0; i < 20; i++) await tick()
		expect(frame()).not.toContain('[Image #1]')
		expect(frame()).not.toContain(PLACEHOLDER)
		expect(written()).toContain(deleteSequence(Number(id)))
		app.unmount()
	})

	it('takes the preview away while a list is open over the box', async () => {
		const { app, frame, press } = await mount({
			pictures: true,
			mentionCandidates: ['src/a.ts'],
		})
		expect(frame()).toContain(PLACEHOLDER)
		await press('@')
		expect(frame()).not.toContain(PLACEHOLDER)
		app.unmount()
	})

	it('is as it was where pictures are not drawn', async () => {
		const { app, written } = await mount()
		expect(written()).toContain('[Image #1]')
		expect(written()).not.toContain('\x1b_G')
		expect(written()).not.toContain(PLACEHOLDER)
		app.unmount()
	})
})
