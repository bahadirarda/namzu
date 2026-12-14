import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The header is the tabs at the left and ONE group of icon buttons at the right. Three loose children
// under `justify-content: space-between` put the expand icon in the middle of the header.

const dir = fileURLToPath(new URL('.', import.meta.url))
const tsx = readFileSync(`${dir}project-threads-panel.tsx`, 'utf8')
const grid = readFileSync(`${dir}pane-grid.css`, 'utf8')

describe('the project panel header', () => {
	it('puts the expand and close buttons in one pane-actions group', () => {
		const group = tsx.match(
			/<div className="pane-actions" data-project-panel-actions>([\s\S]*?)\n\t\t\t\t<\/div>/,
		)?.[1]
		expect(group).toBeDefined()
		expect(group).toContain('Make the project panel')
		expect(group).toContain('Close the project panel')
	})

	it('has exactly two children in the head: the tabs and the group', () => {
		const head = tsx.slice(tsx.indexOf('project-threads-head'), tsx.indexOf('project-threads-body'))
		expect(head.match(/^\t\t\t\t<(div|Button)\b/gm)?.length).toBe(2)
	})

	it('spaces the group by the panel control gap', () => {
		expect(grid).toMatch(/\.pane-actions\s*\{[^}]*gap:\s*var\(--panel-control-gap\)/)
	})
})
