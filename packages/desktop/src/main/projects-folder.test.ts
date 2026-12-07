import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectsFolderNote, resolveProjectsFolder } from './projects-folder.js'

const documents = join('/home', 'me', 'Documents')
const root = process.platform === 'win32' ? 'C:\\Work' : '/work'

describe('where a new project goes', () => {
	it('is Documents/Namzu with nothing set', () => {
		expect(resolveProjectsFolder({ documents })).toEqual({
			path: join(documents, 'Namzu'),
			source: 'documents',
		})
	})
	it('reads the environment first, then the setting, then the profile, then Documents', () => {
		const all = {
			environment: join(root, 'env'),
			setting: join(root, 'setting'),
			profileFolder: join(root, 'profile'),
			documents,
		}
		expect(resolveProjectsFolder(all).source).toBe('environment')
		expect(resolveProjectsFolder({ ...all, environment: undefined }).source).toBe('setting')
		expect(resolveProjectsFolder({ ...all, environment: '', setting: '' }).source).toBe('profile')
		expect(resolveProjectsFolder({ documents }).source).toBe('documents')
	})
	it('keeps a test profile out of the real Documents', () => {
		const result = resolveProjectsFolder({ documents, profileFolder: join(root, 'profile') })
		expect(result.path).toBe(join(root, 'profile'))
	})
	it('ignores a relative path, which would land wherever the app started', () => {
		expect(
			resolveProjectsFolder({ documents, setting: 'projects', environment: '..' }).source,
		).toBe('documents')
	})
	it('names the real folder in the form', () => {
		expect(projectsFolderNote({ path: join(root, 'x'), source: 'setting' })).toBe(
			`Namzu makes the folder in ${join(root, 'x')}.`,
		)
	})
})
