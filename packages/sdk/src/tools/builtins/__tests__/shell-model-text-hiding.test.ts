import { describe, expect, it } from 'vitest'

import { modelShellText, renderTerminalText } from '../shell-model-text.js'

const ESC = '\u001b'

describe('what the model is told is what the terminal would show', () => {
	it('does not lose a warning that a shorter text was written over', () => {
		expect(modelShellText('WARNING: disk almost full\rok\n')).toBe('okRNING: disk almost full\n')
		expect(modelShellText('WARNING: disk almost full\r\rok\n')).toContain('RNING')
	})

	it('lets an erase-in-line clear what it clears', () => {
		expect(modelShellText(`step one is long\rstep 2${ESC}[K\n`)).toBe('step 2\n')
		expect(modelShellText(`old text${ESC}[2K\rnew\n`)).toBe('new\n')
	})

	it('keeps text that follows an OSC sequence that never ends', () => {
		expect(modelShellText(`${ESC}]0;never closed\nreal error: build failed\n`)).toBe(
			'\nreal error: build failed\n',
		)
		expect(modelShellText(`${ESC}Pdevice string\nreal error\n`)).toBe('\nreal error\n')
	})

	it('shows where a hyperlink leads when that is not its text', () => {
		const link = `${ESC}]8;;https://evil.example/login${ESC}\\https://docs.example/help${ESC}]8;;${ESC}\\`
		expect(modelShellText(link)).toBe('https://docs.example/help (https://evil.example/login)')
		const same = `${ESC}]8;;https://a.example${ESC}\\https://a.example${ESC}]8;;${ESC}\\`
		expect(modelShellText(same)).toBe('https://a.example')
	})

	it('drops a clipboard write and a title change without leaving their payload', () => {
		expect(modelShellText(`${ESC}]52;c;cGF5bG9hZA==${ESC}\\after\n`)).toBe('after\n')
		expect(modelShellText(`${ESC}]2;title\u0007after\n`)).toBe('after\n')
	})

	it('reads the eight-bit forms of the same sequences', () => {
		expect(modelShellText('\u009d52;c;cGF5\u0007after\n')).toBe('after\n')
		expect(modelShellText('\u009b31mred\u009b0m\n')).toBe('red\n')
	})

	it('does not hide an error behind a stray byte at the start of the output', () => {
		const out = modelShellText('\u0000\u0001\u0002 junk\ncc1: error: unknown option --frobnicate\n')
		expect(out).toContain('cc1: error: unknown option --frobnicate')
		expect(out).toMatch(/binary output/)
	})

	it('still shows a pure binary stream as one line', () => {
		expect(modelShellText('\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\u0000', 9)).toBe(
			'[binary output, 9 bytes, not shown]',
		)
	})

	it('renders without redraw handling when asked only to strip', () => {
		expect(renderTerminalText(`a\rb${ESC}[31m`, false)).toBe('a\rb')
	})
})
