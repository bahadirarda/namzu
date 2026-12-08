import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const config = readFileSync(join(__dirname, '../../electron-builder.yml'), 'utf8')

describe('opening a .nzx with Namzu', () => {
	it('the installer config registers the nzx type with a name, a description and a role', () => {
		const block = config.slice(config.indexOf('fileAssociations:'))
		expect(block.slice(0, block.indexOf('\nasar:'))).toMatch(
			/- ext: nzx\n\s+name: Namzu extension\n\s+description: .+\n\s+role: Viewer/,
		)
	})
	it('sits at the top level, so Windows and the macOS Info.plist both take it', () => {
		expect(config).toMatch(/^fileAssociations:/m)
		expect(config).not.toMatch(/^\s+fileAssociations:/m)
	})
})
