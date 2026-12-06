import { describe, expect, it } from 'vitest'
import { outputToProjectPath, tidyOutputPath } from './output-path.js'

const root = 'C:\\work\\proj'
const to = (path: string, roots: string[] = [root]) => outputToProjectPath(path, roots, 'win32')

describe('output paths', () => {
	it.each([
		['C:\\work\\proj\\out\\a.json', 'out/a.json'],
		['c:\\work\\proj\\out\\a.json', 'out/a.json'],
		['C:/work/proj/out/a.json', 'out/a.json'],
		['c:/WORK/Proj/out/a.json', 'out/a.json'],
		['\\\\?\\C:\\work\\proj\\out\\a.json', 'out/a.json'],
		['//?/c:/work/proj/out/a.json', 'out/a.json'],
		['/mnt/c/work/proj/out/a.json', 'out/a.json'],
		['C:\\work\\proj\\\\out\\.\\x\\..\\a.json', 'out/a.json'],
		['out\\a.json', 'out/a.json'],
		['./out/a.json', 'out/a.json'],
	])('%s is inside the project', (path, expected) => {
		expect(to(path)).toBe(expected)
	})
	it('keeps a trailing separator on the root harmless', () => {
		expect(to('C:/work/proj/a.json', ['C:\\work\\proj\\'])).toBe('a.json')
	})
	it('does not take a sibling folder with the same prefix', () => {
		expect(to('C:\\work\\proj2\\a.json')).toBe('C:/work/proj2/a.json')
	})
	it('leaves another drive and a traversal outside', () => {
		expect(to('D:\\work\\proj\\a.json')).toBe('D:/work/proj/a.json')
		expect(to('C:\\work\\proj\\..\\secret.json')).toBe('C:/work/secret.json')
		expect(to('../secret.json')).toBe('../secret.json')
		expect(to('/mnt/d/work/proj/a.json')).toBe('D:/work/proj/a.json')
	})
	it('compares case on posix', () => {
		expect(outputToProjectPath('/Home/p/a.json', ['/home/p'], 'posix')).toBe('/Home/p/a.json')
		expect(outputToProjectPath('/home/p/a.json', ['/home/p'], 'posix')).toBe('a.json')
		expect(tidyOutputPath('/mnt/c/x', 'posix')).toBe('/mnt/c/x')
	})
})
