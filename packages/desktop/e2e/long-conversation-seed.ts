/**
 * Writes one long conversation into a Namzu home, by the CLI's own session store. Run from packages/cli with tsx:
 *   node --import tsx long-conversation-seed.ts <home> <folder> <name> <turns> <bytes in a turn> <lines of a reply>
 * Every turn asks "<name> turn <n>." and is answered in lines; its log also holds as many bytes of records that
 * are not drawn, as the work of a turn leaves them. Used by long-conversation.test.mjs; touches only that home.
 */
import {
	DiskSessionLog,
	createAssistantMessage,
	createUserMessage,
	generateMessageId,
	generateTurnId,
} from '@namzu/sdk'
import { closeSessions, openSessions, refreshIndex, startConversation } from '../../cli/src/integrations/sessions/store.js'

const [home, folder, name, turns, bytes, lines] = process.argv.slice(2)
if (!home || !folder || !name || !turns || !bytes || !lines)
	throw new Error('usage: <home> <folder> <name> <turns> <bytes in a turn> <lines of a reply>')
const PIECE = 100_000
const state = await openSessions(folder, { stateRoot: home })
const sessionId = await startConversation(state)
const log = DiskSessionLog.at(state.paths, { sessionId }, { sync: false })
const lease = await log.claim({ holder: 'e2e:seed', ttlMs: 600_000 })
if (!lease) throw new Error('The log is in use.')
for (let turn = 1; turn <= Number(turns); turn++) {
	const turnId = generateTurnId()
	const userMessageId = generateMessageId()
	await log.beginTurn(lease, {
		turnId,
		userMessageId,
		config: { model: 'gpt-e2e-1', timeoutMs: 0, tokenBudget: 0 },
	})
	const write = (record: object) => log.append(lease, { ...record, turnId } as never)
	await write({
		type: 'message',
		messageId: userMessageId,
		role: 'user',
		content: createUserMessage(`${name} turn ${turn}.`),
	})
	for (let left = Number(bytes); left > 0; left -= PIECE)
		await write({
			type: 'message_completed',
			iteration: 1,
			messageId: generateMessageId(),
			stopReason: 'end_turn',
			content: 'w'.repeat(Math.min(left, PIECE)),
		})
	await write({
		type: 'message',
		messageId: generateMessageId(),
		role: 'assistant',
		content: createAssistantMessage(
			Array.from({ length: Number(lines) }, (_, at) => `${name} turn ${turn} line ${at + 1}.`).join('\n\n'),
		),
	})
	await write({
		type: 'turn_completed',
		result: '',
		settlement: {
			status: 'completed',
			iterations: 1,
			usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 },
			cost: { totalCost: 0, cacheDiscount: 0, unpricedTokens: 0 },
			durationMs: 0,
			resultSource: 'model',
			abandonedTaskIds: [],
			abandonedJobIds: [],
		},
	})
}
await log.release(lease)
await refreshIndex(state, sessionId)
closeSessions(state)
process.stdout.write(sessionId)
