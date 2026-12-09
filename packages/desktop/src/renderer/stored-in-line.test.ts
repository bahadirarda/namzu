import { describe, expect, it } from 'vitest'

import { readProviderConnections } from '../shared/provider-connections.js'
import { storedInLine } from './provider-connections-model.js'

const base = {
	id: 'anthropic',
	label: 'Anthropic',
	state: 'connected',
	canSaveKey: true,
	hasSavedKey: false,
}

describe('the "Stored in" line of a sign-in row', () => {
	it('shows what the engine said, as one plain line', () => {
		const [row] = readProviderConnections({
			providers: [
				{ ...base, storedIn: 'plain file, owner-only (C:\\Users\\a\\.namzu\\credentials.json)' },
			],
		})
		expect(row).toBeDefined()
		expect(storedInLine(row as NonNullable<typeof row>)).toBe(
			'Stored in: plain file, owner-only (C:\\Users\\a\\.namzu\\credentials.json)',
		)
	})

	it('has no line when an older engine does not send the field', () => {
		const [row] = readProviderConnections({ providers: [base] })
		expect(row).toBeDefined()
		expect(row).not.toHaveProperty('storedIn')
		expect(storedInLine(row as NonNullable<typeof row>)).toBeUndefined()
	})

	it('drops a value that is not text, or is far too long, rather than showing it', () => {
		const rows = readProviderConnections({
			providers: [
				{ ...base, id: 'a', storedIn: 42 },
				{ ...base, id: 'b', storedIn: 'x'.repeat(601) },
				{ ...base, id: 'c', storedIn: '   ' },
			],
		})
		expect(rows.map((row) => storedInLine(row))).toEqual([undefined, undefined, undefined])
	})
})
