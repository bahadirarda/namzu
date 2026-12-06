import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { FileBreadcrumb, folderBasename } from './file-view.js'

const render = (props: { projectName: string; projectFolder?: string }) =>
	renderToStaticMarkup(
		createElement(FileBreadcrumb, { ...props, path: 'src/a.ts', onReveal: vi.fn() }),
	)

it('reads the folder name from either kind of path', () => {
	expect(folderBasename('/home/me/work/site-2')).toBe('site-2')
	expect(folderBasename('C:\\Users\\me\\site-2\\')).toBe('site-2')
	expect(folderBasename(undefined)).toBe('')
})

it('leads with the real folder when the project was renamed, keeping the name as its title', () => {
	const html = render({ projectName: 'My Site', projectFolder: '/home/me/work/project-3' })
	expect(html).toContain('>project-3</button>')
	expect(html).toContain('title="My Site"')
	expect(html).not.toContain('>My Site<')
})

it('leads with the folder and no title when the names agree, or with the name when no folder is given', () => {
	const same = render({ projectName: 'site', projectFolder: '/home/me/site' })
	expect(same).toContain('>site</button>')
	expect(same).not.toContain('title="site"')
	expect(render({ projectName: 'Only name' })).toContain('>Only name</button>')
})
