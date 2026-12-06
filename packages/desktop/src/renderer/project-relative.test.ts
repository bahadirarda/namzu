import { describe, expect, it } from 'vitest'
import { projectRelativePath } from './project-relative.js'

describe('projectRelativePath', () => {
	it.each([
		['C:\\work\\app', 'C:\\work\\app\\data\\out.json', 'data/out.json'],
		['C:\\Work\\App', 'c:/work/app/out.json', 'out.json'],
		['C:\\work\\app', '/mnt/c/work/app/out.json', 'out.json'],
		['/home/me/app', '\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\a\\b.json', 'a/b.json'],
		['\\\\wsl$\\Ubuntu\\home\\me\\app', '/home/me/app/b.json', 'b.json'],
		['/home/me/app', '/home/me/app/b.json', 'b.json'],
		['/home/me/app', '/home/me/other/b.json', '/home/me/other/b.json'],
		['/home/me/app', '/home/me/app2/b.json', '/home/me/app2/b.json'],
		['/home/me/app', 'already/relative.json', 'already/relative.json'],
	])('%s + %s', (root, path, expected) => {
		expect(projectRelativePath(root, path)).toBe(expected)
	})
	it('keeps the path when there is no project', () => {
		expect(projectRelativePath(undefined, '/x/y.json')).toBe('/x/y.json')
	})
})
