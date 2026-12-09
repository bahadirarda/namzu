/**
 * A stand-in for an operating-system secret store: items in a map, a size limit, and a way to make
 * any call fail the way a real store does. No test touches a real keychain or bus.
 */

import {
	type OsKeyDriver,
	OsStoreError,
	type OsStoreProblem,
	osProblemSentence,
} from '../integrations/credentials/os-store.js'

export interface FakeOsDriver extends OsKeyDriver {
	readonly items: Map<string, string>
	readonly calls: string[]
	/** Make the next calls of `op` throw this problem, until `clear()`. */
	failWith(op: 'read' | 'write' | 'erase', problem: OsStoreProblem | null): void
	/** Accept writes without keeping them (a store that silently loses data). */
	dropWrites: boolean
	/** Keep something else than what was written. */
	corruptWrites: boolean
}

export function createFakeOsDriver(
	options: {
		readonly maxValueBytes?: number
		/** The size the store really refuses above, when it differs from what it reports. */
		readonly refuseAbove?: number
		/** Refuse the inline document (anything with entries in it) and take only a pointer to the file. */
		readonly refuseDocuments?: boolean
		readonly id?: OsKeyDriver['id']
	} = {},
): FakeOsDriver {
	const items = new Map<string, string>()
	const calls: string[] = []
	const failing: Partial<Record<'read' | 'write' | 'erase', OsStoreProblem>> = {}
	const label = options.id === 'secret-service' ? 'Secret Service' : 'macOS Keychain'
	const fail = (op: 'read' | 'write' | 'erase'): void => {
		const problem = failing[op]
		if (problem !== undefined) throw new OsStoreError(problem, osProblemSentence(problem, label))
	}
	const driver: FakeOsDriver = {
		id: options.id ?? 'macos-keychain',
		label,
		maxValueBytes: options.maxValueBytes ?? 100_000,
		items,
		calls,
		dropWrites: false,
		corruptWrites: false,
		failWith(op, problem) {
			if (problem === null) delete failing[op]
			else failing[op] = problem
		},
		read(service, account) {
			calls.push(`read ${service}/${account}`)
			fail('read')
			return items.get(`${service}/${account}`) ?? null
		},
		write(service, account, value) {
			calls.push(`write ${service}/${account}`)
			fail('write')
			if (options.refuseDocuments && value.includes('"entries"')) {
				throw new OsStoreError('too-large', osProblemSentence('too-large', label))
			}
			if (Buffer.byteLength(value, 'utf8') > (options.refuseAbove ?? driver.maxValueBytes)) {
				throw new OsStoreError('too-large', osProblemSentence('too-large', label))
			}
			if (driver.dropWrites) return
			items.set(`${service}/${account}`, driver.corruptWrites ? `${value} ` : value)
		},
		erase(service, account) {
			calls.push(`erase ${service}/${account}`)
			fail('erase')
			items.delete(`${service}/${account}`)
		},
	}
	return driver
}
