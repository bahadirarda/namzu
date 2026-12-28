/**
 * Dictation into another app asks the Mac helper what has the keyboard, asks again once the person
 * has finished speaking, and types only for that place. Proven without a Mac: a scripted helper
 * answers where the app would, and the Swift rules are tested by the helper's own test entry.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { A11yProcess } from '../a11y/index.js'
import { createMacDictationHelper } from '../a11y/macos.js'

type Handler = (request: Record<string, unknown>) => Record<string, unknown>

class ScriptedHelper implements A11yProcess {
	readonly asked: Record<string, unknown>[] = []
	private line: ((line: string) => void) | undefined
	constructor(private readonly handlers: Record<string, Handler>) {}
	write(text: string): void {
		const request = JSON.parse(text) as Record<string, unknown>
		if (request.cmd === 'quit') return
		this.asked.push(request)
		const handler = this.handlers[String(request.cmd)]
		queueMicrotask(() =>
			this.line?.(
				JSON.stringify(
					handler
						? { id: request.id, ok: true, ...handler(request) }
						: { id: request.id, ok: false, code: 'unknown_command' },
				),
			),
		)
	}
	onLine(handler: (line: string) => void): void {
		this.line = handler
		queueMicrotask(() => handler(JSON.stringify({ ok: true, hello: true, version: 1 })))
	}
	onExit(): void {}
	kill(): void {}
}

function dictation(handlers: Record<string, Handler>) {
	const helper = new ScriptedHelper(handlers)
	const client = createMacDictationHelper({
		env: {},
		spawnHelper: () => helper,
	})
	if (!client) throw new Error('no helper')
	return { helper, client }
}

describe('dictation into another app', () => {
	it('reads what has the keyboard as a person begins to speak', async () => {
		const { client } = dictation({
			dictation_target: () => ({
				token: 4,
				accessibility: true,
				field: 'text',
				terminal: false,
				app: 'TextEdit',
				pid: 7,
				hwnd: 501,
			}),
		})
		expect(await client.target()).toEqual({
			token: 4,
			accessibility: true,
			field: 'text',
			terminal: false,
			app: 'TextEdit',
			pid: 7,
			windowId: '501',
		})
		await client.close()
	})

	it('takes a field it does not know for no field, and keeps the file name of an app', async () => {
		const { client } = dictation({
			dictation_target: () => ({
				token: 1,
				accessibility: false,
				field: 'web',
				app: 'Ekran Paylaşımı',
				file: 'Screen Sharing',
			}),
		})
		expect(await client.target()).toEqual({
			token: 1,
			accessibility: false,
			field: 'none',
			terminal: false,
			app: 'Ekran Paylaşımı',
			file: 'Screen Sharing',
		})
		await client.close()
	})

	it('asks about the same place again and types only for it', async () => {
		const { client, helper } = dictation({
			dictation_place: () => ({
				accessibility: true,
				same: true,
				field: 'text',
				before: 'm.',
				actionRevision: 12,
			}),
			live_text: (request) => ({
				typed: String(request.text).length,
				hwnd: request.hwnd,
			}),
		})
		expect(await client.place(4)).toEqual({
			accessibility: true,
			same: true,
			field: 'text',
			before: 'm.',
			actionRevision: 12,
		})
		expect(
			await client.type({
				windowId: '501',
				pid: 7,
				text: ' Selam',
				expiresAt: 1,
				exclude: [3],
				actionRevision: 12,
				dictation: 4,
			}),
		).toEqual({ typed: 6 })
		expect(helper.asked.find((request) => request.cmd === 'live_text')).toMatchObject({
			dictation: 4,
			hwnd: 501,
			pid: 7,
			text: ' Selam',
			actionRevision: 12,
		})
		await client.close()
	})

	it('refuses an answer that does not say what has the keyboard', async () => {
		const { client } = dictation({
			dictation_target: () => ({}),
			dictation_place: () => ({}),
		})
		await expect(client.target()).rejects.toMatchObject({ code: 'bad_reply' })
		await expect(client.place(1)).rejects.toMatchObject({ code: 'bad_reply' })
		await client.close()
	})

	it('quiets the sound and restores it in that order, on the one connection', async () => {
		const { helper, client } = dictation({ sound_quiet: () => ({}), sound_restore: () => ({}) })
		// Asked at once: the restore must not overtake the quiet, nor be dropped before a connection.
		await Promise.all([client.quietSound(), client.restoreSound()])
		expect(helper.asked.map((request) => request.cmd)).toEqual(['sound_quiet', 'sound_restore'])
		await client.close()
	})

	it('starts no helper to restore a sound that was never quieted', async () => {
		const { helper, client } = dictation({ sound_restore: () => ({}) })
		await client.restoreSound()
		expect(helper.asked).toEqual([])
		await client.close()
	})

	it('says so where the helper does not know how', async () => {
		const { client } = dictation({})
		await expect(client.quietSound()).rejects.toMatchObject({ code: 'unknown_command' })
		await client.close()
	})

	it('has the helper keep the sound only for as long as its connection', () => {
		const source = readFileSync(new URL('../../helper-macos/main.swift', import.meta.url), 'utf8')
		expect(source).toMatch(/inputOwner\.connectionEnded\(number\)\s+soundQuiet\.restore\(number\)/)
		expect(source).toContain('func testSoundRules()')
		expect(source).toContain('\ntestSoundRules()\n')
		expect(source).toContain('SoundGuard.run(defaultSoundOutput(), input: STDIN_FILENO)')
	})

	it('has the helper answer both questions and test its own rules', () => {
		const source = readFileSync(new URL('../../helper-macos/main.swift', import.meta.url), 'utf8')
		expect(source).toContain('case "dictation_target": return dictationTargetReply()')
		expect(source).toContain('case "dictation_place": return dictationPlaceReply(req)')
		expect(source).toContain('func testDictationRules()')
		expect(source).toContain('\ntestDictationRules()\n')
		// The words start only in the control that was spoken for.
		expect(source).toContain('held = spoken ??')
	})
})
