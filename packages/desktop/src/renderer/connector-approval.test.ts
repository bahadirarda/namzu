import { describe, expect, it } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { approvalFlags, buildApprovalCard } from './approval-card-model.js'

type Call = PermissionView['calls'][number]

const call = (name: string, extra: Partial<Call> = {}): Call => ({
	id: `c-${name}-${extra.askReason ?? ''}`,
	name,
	input: {},
	isDestructive: false,
	...extra,
})

const request = (...calls: Call[]): PermissionView => ({
	id: 'r',
	sessionId: 's',
	projectId: 'p',
	calls,
})

const CHANGED = 'This tool has changed since you chose to always allow it.'
const FILE = 'After you allow a file to drive, it may get more.'
const EVERY_TIME = 'Namzu asks about this every time, whatever you allowed before.'

describe('the approval of connector calls', () => {
	it('says why each connector call of the batch is asked for, each cause once', () => {
		const card = buildApprovalCard(
			request(
				call('mcp__drive__upload', { askReason: FILE }),
				call('mcp__issues__create', { askReason: CHANGED }),
				call('mcp__drive__upload_more', { askReason: FILE }),
				call('fetch_thing', { askReason: 'A cause of another call.' }),
			),
		)

		expect(card.askReason).toBe(`${FILE} ${CHANGED}`)
	})

	it('says no cause when the engine gave none', () => {
		expect(buildApprovalCard(request(call('mcp__drive__list')))).not.toHaveProperty('askReason')
	})

	it('lets the cause stand instead of the general note about being asked every time', () => {
		const flags = (extra: Partial<Call>) => {
			const permission = request(call('mcp__drive__upload', { alwaysAsk: true, ...extra }))
			return approvalFlags(buildApprovalCard(permission), permission)
		}

		expect(flags({})).toContain(EVERY_TIME)
		expect(flags({ askReason: FILE })).not.toContain(EVERY_TIME)
	})
})
