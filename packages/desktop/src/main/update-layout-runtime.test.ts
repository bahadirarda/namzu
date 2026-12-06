import { describe, expect, it } from 'vitest'
import { isSelfCheck, noteText, notesFor, selfCheckText } from './update-layout-runtime.js'
import { parseHelperAnswer, prepareArgs } from './update-layout-tools.js'
import { parseCurrentFile } from './update-layout.js'

const file = (text: string) => parseCurrentFile(text)

describe('the health check answer', () => {
	it('prints exactly the two lines the helper reads', () => {
		expect(selfCheckText('0.8.48')).toBe('namzu-app/0.8.48\nengine-protocol 1\n')
		expect(isSelfCheck(['x', '--self-check', '--user-data-dir=y'])).toBe(true)
		expect(isSelfCheck(['x'])).toBe(false)
	})
})

describe('what the last switch says', () => {
	it('tells a rollback once and an update once', () => {
		const f = file(
			'{"current":"0.8.47","previous":"0.8.46","state":"ok","failed":[{"version":"0.8.48","reason":"exited-early","at":1}]}',
		)
		const first = notesFor(f, '0.8.47', new Set())
		expect(first.map((n) => n.kind).sort()).toEqual(['rolled-back', 'updated'])
		expect(first.find((n) => n.kind === 'rolled-back')?.text).toBe(
			noteText('rolled-back', '0.8.48'),
		)
		expect(notesFor(f, '0.8.47', new Set(['rolled-back:0.8.48', 'updated:0.8.47']))).toEqual([])
	})
	it('says nothing for a first install or an unreadable file', () => {
		expect(notesFor(file('{"current":"0.8.47","state":"ok"}'), '0.8.47', new Set())).toEqual([])
		expect(notesFor(undefined, '0.8.47', new Set())).toEqual([])
	})
})

describe('the helper commands', () => {
	it('reads the last JSON line', () => {
		expect(parseHelperAnswer('noise\n{"ok":true,"x":1}\n')).toEqual({ ok: true })
		expect(parseHelperAnswer('{"ok":false,"code":"verify-failed","message":"m"}')).toEqual({
			ok: false,
			code: 'verify-failed',
			message: 'm',
		})
		expect(parseHelperAnswer('nothing')).toBeUndefined()
	})
	it('builds prepare and health-only arguments', () => {
		const base = { helper: 'h', root: 'R', version: '1.2.3', engineProtocol: '1-1', cwd: 'c' }
		expect(
			prepareArgs({
				...base,
				archive: 'A',
				archiveSha512: 'a'.repeat(128),
				manifestDigest: 'b'.repeat(64),
			}),
		).toEqual([
			'--prepare',
			'--install',
			'R',
			'--version',
			'1.2.3',
			'--archive',
			'A',
			'--archive-sha512',
			'a'.repeat(128),
			'--manifest-digest',
			'b'.repeat(64),
			'--engine-protocol',
			'1-1',
		])
		expect(prepareArgs(base)).toEqual([
			'--health',
			'--install',
			'R',
			'--version',
			'1.2.3',
			'--engine-protocol',
			'1-1',
		])
	})
})
