import { win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { powershellEscalations, shellEscalations } from '../../runtime/query/path-escalation.js'
import { resolveWithin } from '../paths.js'
import {
	hiddenWindowsOperand,
	hiddenWindowsPathReason,
	windowsBashDirectory,
} from '../windows-path.js'

describe('a Windows path that hides what it names', () => {
	it.each([
		['\\\\?\\C:\\work\\a.txt', 'device'],
		['\\\\.\\PhysicalDrive0', 'device'],
		['\\??\\C:\\work', 'device'],
		['//?/C:/work', 'device'],
		['\\\\server\\share\\a', 'UNC'],
		['C:\\work\\a.txt:stream', 'data stream'],
		['C:\\work\\PROGRA~1\\x', 'short name'],
		['C:\\work\\a.', 'dot or a space'],
		['C:\\work\\a \\b', 'dot or a space'],
		['C:\\work\\NUL', 'DOS device'],
		['C:\\work\\con.txt', 'DOS device'],
		['C:\\work\\Com1', 'DOS device'],
		['C:\\work\\LPT9.log', 'DOS device'],
		['C:\\work\\...\\x', 'dots'],
		['src/.../x', 'dots'],
	])('%s is asked about', (path, word) => {
		expect(hiddenWindowsPathReason(path)).toContain(word)
	})

	it.each([
		'C:\\work\\a.txt',
		'C:/work/src/index.ts',
		'src\\..\\lib',
		'.\\x',
		'C:\\work\\.git\\config',
		'C:\\work\\console.log',
		'C:\\work\\com10.txt',
		'C:\\work\\..a',
		'relative/path',
	])('%s reads as it is', (path) => {
		expect(hiddenWindowsPathReason(path)).toBeUndefined()
	})

	it('looks only below a root for a root that carries a short alias', () => {
		const roots = ['C:\\Users\\RUNNER~1\\ws']
		expect(hiddenWindowsOperand('C:\\Users\\RUNNER~1\\ws\\src\\a.ts', roots)).toBeUndefined()
		expect(hiddenWindowsOperand('C:\\Users\\RUNNER~1\\ws\\PROGRA~1', roots)).toContain('short name')
		expect(hiddenWindowsOperand('C:\\Users\\RUNNER~1\\other', roots)).toContain('short name')
		expect(hiddenWindowsOperand('\\\\?\\C:\\Users\\RUNNER~1\\ws\\a', roots)).toContain('device')
	})
})

describe('the folder Git Bash reports', () => {
	it('turns the drive form into a Windows path', () => {
		expect(windowsBashDirectory('C:/Users/me/work')).toBe('C:\\Users\\me\\work')
		expect(windowsBashDirectory('d:/a')).toBe('d:\\a')
	})

	it.each([
		'/c/Users/me',
		'work',
		'//server/share/x',
		'C:/Users/ME~1/work',
		'C:/work/a:b',
		'C:/work/nul',
	])('does not carry %s', (reported) => {
		expect(windowsBashDirectory(reported)).toBeUndefined()
	})
})

describe('the file tools on a Windows host', () => {
	const original = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
	afterEach(() => Object.defineProperty(process, 'platform', original))

	it('refuse a hiding spelling below the root and pass the plain one', () => {
		// The path rules of the host are the test machine's, so only POSIX-looking input is resolved
		// here; the Windows rules themselves are covered above and in windows-path.test.ts.
		Object.defineProperty(process, 'platform', { value: 'win32' })
		expect(resolveWithin('/ws', 'src/a.ts')).toBe('/ws/src/a.ts')
		expect(() => resolveWithin('/ws', 'src/PROGRA~1/a.ts')).toThrow(/hides what it names/)
		expect(() => resolveWithin('/ws', 'a.txt:stream')).toThrow(/hides what it names/)
		expect(() => resolveWithin('/ws', 'logs/nul.txt')).toThrow(/hides what it names/)
	})

	it('leave a POSIX host alone', () => {
		expect(resolveWithin('/ws', 'src/PROGRA~1/a.ts')).toBe('/ws/src/PROGRA~1/a.ts')
	})
})

describe('the shell readers', () => {
	const roots = ['C:\\ws']

	it('ask about a PowerShell operand that hides what it names', async () => {
		for (const line of [
			'Get-Content C:\\ws\\PROGRA~1\\a.txt',
			'Get-Content C:\\ws\\a.txt:hidden',
			'Get-Content C:\\ws\\nul',
			'Get-Content \\\\?\\C:\\ws\\a.txt',
			'Get-Content src\\...\\a.txt',
		]) {
			const result = await powershellEscalations(line, {
				roots,
				cwd: 'C:\\ws',
				reviewOutside: true,
				platform: 'win32',
			})
			expect(result.outsidePaths, line).not.toEqual([])
		}
		const plain = await powershellEscalations('Get-Content C:\\ws\\src\\a.txt', {
			roots,
			cwd: 'C:\\ws',
			reviewOutside: true,
			platform: 'win32',
		})
		expect(plain.outsidePaths).toEqual([])
	})

	it('ask about a bash path that hides what it names, only for a Windows line', async () => {
		const ctx = { roots: ['/ws'], cwd: '/ws', reviewOutside: true } as const
		const hidden = await shellEscalations('cat src/PROGRA~1/a.txt', 'bash', {
			...ctx,
			platform: 'win32',
		})
		expect(hidden.outsidePaths).toEqual(['src/PROGRA~1/a.txt'])
		const posix = await shellEscalations('cat src/PROGRA~1/a.txt', 'bash', ctx)
		expect(posix.outsidePaths).toEqual([])
		const plain = await shellEscalations('cat src/a.txt', 'bash', { ...ctx, platform: 'win32' })
		expect(plain.outsidePaths).toEqual([])
	})
})

describe('a Git Bash folder below a root with a short alias', () => {
	it('is carried, while a short name below the root is not', () => {
		const roots = ['C:\\Users\\RUNNER~1\\work']
		expect(windowsBashDirectory('C:/Users/RUNNER~1/work/src', win32, roots)).toBe(
			'C:\\Users\\RUNNER~1\\work\\src',
		)
		expect(windowsBashDirectory('C:/Users/RUNNER~1/work/PROGRA~1', win32, roots)).toBeUndefined()
	})
})
