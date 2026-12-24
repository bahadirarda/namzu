import { describe, expect, it } from 'vitest'
import {
	addressText,
	cleanPath,
	fileAllowed,
	fileUrl,
	isInside,
	pathOfFileUrl,
	resolveAddress,
} from './browser-address.js'

const win = { workFolder: 'C:\\Users\\me\\work', caseless: true }
const posix = { workFolder: '/home/me/work', caseless: false }

describe('paths', () => {
	it('resolves dots and slashes', () => {
		expect(cleanPath('C:\\a\\b\\..\\c\\.\\d')).toBe('C:/a/c/d')
		expect(cleanPath('/a//b/../c/')).toBe('/a/c')
		expect(cleanPath('C:\\')).toBe('C:/')
	})
	it('knows inside from beside', () => {
		expect(isInside('/home/me/work', '/home/me/work/a/b.html', false)).toBe(true)
		expect(isInside('/home/me/work', '/home/me/work', false)).toBe(true)
		expect(isInside('/home/me/work', '/home/me/work-two/a.html', false)).toBe(false)
		expect(isInside('/home/me/work', '/home/me/work/../x.html', false)).toBe(false)
		expect(isInside('C:/Users/me/work', 'c:/users/me/WORK/a.html', true)).toBe(true)
		expect(isInside('C:/Users/me/work', 'c:/users/me/WORK/a.html', false)).toBe(false)
	})
	it('round trips a file address, with spaces and a drive', () => {
		const url = fileUrl('C:\\Users\\me\\my work\\index.html')
		expect(url).toBe('file:///C:/Users/me/my%20work/index.html')
		expect(pathOfFileUrl(url)).toBe('C:/Users/me/my work/index.html')
		expect(pathOfFileUrl(fileUrl('/home/me/a b.html'))).toBe('/home/me/a b.html')
	})
	it('shows the whole local path in the bar', () => {
		expect(addressText('file:///C:/Users/me/work/index.html')).toBe('C:/Users/me/work/index.html')
		expect(addressText('https://example.com/a')).toBe('https://example.com/a')
		expect(addressText('about:blank')).toBe('')
	})
})

describe('resolveAddress', () => {
	it('opens a file inside the work folder', () => {
		expect(resolveAddress('C:\\Users\\me\\work\\site\\index.html', win)).toEqual({
			ok: true,
			url: 'file:///C:/Users/me/work/site/index.html',
		})
		expect(resolveAddress('file:///home/me/work/a.html', posix)).toEqual({
			ok: true,
			url: 'file:///home/me/work/a.html',
		})
	})
	it('refuses a file outside it, however it is spelled', () => {
		for (const text of [
			'C:\\Users\\me\\.ssh\\id_rsa',
			'C:\\Users\\me\\work\\..\\secret.html',
			'file:///C:/Windows/win.ini',
			'/etc/passwd',
		])
			expect(resolveAddress(text, win).ok).toBe(false)
		expect(resolveAddress('/home/me/work/../.ssh/key', posix).ok).toBe(false)
		expect(resolveAddress('file:///home/me/work/../x', posix).ok).toBe(false)
	})
	it('refuses every file when there is no work folder', () => {
		expect(resolveAddress('/tmp/a.html', { workFolder: undefined, caseless: false }).ok).toBe(false)
	})
	it('reads a relative path only when told it came from a turn', () => {
		expect(resolveAddress('site/index.html', posix).ok).toBe(false)
		expect(resolveAddress('site/index.html', posix, { relative: true })).toEqual({
			ok: true,
			url: 'file:///home/me/work/site/index.html',
		})
		expect(resolveAddress('../x.html', posix, { relative: true }).ok).toBe(false)
	})
	it('opens http and https, and adds https to a bare host', () => {
		expect(resolveAddress('http://localhost:3000/a', posix)).toEqual({
			ok: true,
			url: 'http://localhost:3000/a',
		})
		expect(resolveAddress('example.com/x', posix)).toEqual({
			ok: true,
			url: 'https://example.com/x',
		})
		expect(resolveAddress('localhost:8080', posix).ok).toBe(true)
	})
	it('reaches this computer and the local network over http, everything else over https', () => {
		const url = (text: string) => {
			const found = resolveAddress(text, posix)
			return found.ok ? found.url : found.reason
		}
		expect(url('localhost:3000')).toBe('http://localhost:3000/')
		expect(url('app.localhost/x')).toBe('http://app.localhost/x')
		expect(url('127.0.0.1:5173/a?b=1')).toBe('http://127.0.0.1:5173/a?b=1')
		expect(url('[::1]:8080')).toBe('http://[::1]:8080/')
		expect(url('[fd12::1]')).toBe('http://[fd12::1]/')
		expect(url('[fe80::1]')).toBe('http://[fe80::1]/')
		expect(url('[00fd::1]')).toBe('https://[fd::1]/')
		expect(url('[0fe8::1234]')).toBe('https://[fe8::1234]/')
		expect(url('192.168.1.20')).toBe('http://192.168.1.20/')
		expect(url('10.0.0.5:8000')).toBe('http://10.0.0.5:8000/')
		expect(url('172.20.1.1')).toBe('http://172.20.1.1/')
		expect(url('printer.local')).toBe('http://printer.local/')
		expect(url('nas:5000')).toBe('http://nas:5000/')
		expect(url('router/')).toBe('http://router/')
		expect(url('172.32.0.1')).toBe('https://172.32.0.1/')
		expect(url('192.168.example.com')).toBe('https://192.168.example.com/')
		expect(url('localhost.example.com')).toBe('https://localhost.example.com/')
		expect(url('https://localhost:3000')).toBe('https://localhost:3000/')
	})
	it('searches for words typed into the bar, and only there', () => {
		const typed = (text: string) => resolveAddress(text, posix, { search: true })
		for (const [text, query] of [
			['how to boil an egg', 'how+to+boil+an+egg'],
			['weather', 'weather'],
			['error: module not found', 'error%3A+module+not+found'],
			['and / or', 'and+%2F+or'],
			['install @types/node', 'install+%40types%2Fnode'],
			['npm lodash@4.17.21', 'npm+lodash%404.17.21'],
		] as const) {
			expect(typed(text)).toEqual({ ok: true, url: `https://www.google.com/search?q=${query}` })
			expect(resolveAddress(text, posix).ok).toBe(false)
		}
		expect(typed('example.com')).toEqual({ ok: true, url: 'https://example.com/' })
	})
	it('sends nothing that looks like a key, a sign-in, a path or a user’s address', () => {
		const key = `ghp_${'a1B2'.repeat(9)}`
		for (const text of [
			key,
			`why does ${key} fail`,
			'sk-proj-abcdefgh12345678',
			'a9F3kQ7pLm2Xr8Vt4Zn6Bc1Wd5Yh0Js',
			'password=hunter2',
			'open https://x.test/?token=abc123',
			'admin:hunter2@db',
			'me@example.com',
			'mail me@example.com today',
			'ssh deploy@10.0.0.4',
			'root@box',
			'src/main/index.ts',
			'site/index.html',
			'./notes',
			'~/secrets',
			'why is /home/me/work/a.ts red',
			'C:\\Users\\me\\x open',
			'see file:///etc/passwd',
			'javascript:alert(1)',
			'data:text/html,hi',
		]) {
			const found = resolveAddress(text, posix, { search: true })
			expect(found.ok && found.url.startsWith('https://www.google.com/'), text).toBe(false)
		}
	})
	it('refuses other kinds and plain words', () => {
		for (const text of [
			'javascript:alert(1)',
			'data:text/html,hi',
			'ftp://a.b/c',
			'blob:x',
			'hello world',
			'',
			'chrome://gpu',
		])
			expect(resolveAddress(text, posix).ok).toBe(false)
	})
	it('checks a subresource with the same rule', () => {
		expect(fileAllowed('file:///home/me/work/a.css', posix)).toBe(true)
		expect(fileAllowed('file:///home/me/other/a.css', posix)).toBe(false)
		expect(fileAllowed('https://a.b/c.css', posix)).toBe(false)
	})
})
