// Isolated transport fixture: a prompt answers at once, and a summary stays unfinished until the
// person stops it, as the engine answers a cancelled one.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

const methods = ['namzu/project/status', 'namzu/project/trust', 'namzu/conversations/list', 'namzu/conversations/history', 'namzu/conversations/compact', 'namzu/providers/status', 'namzu/providers/select', 'namzu/jobs/list', 'namzu/jobs/read', 'namzu/jobs/stop']
const send = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
const reply = (id, result) => send({ id, result })
const update = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } })
const summaries = new Map()
const lines = createInterface({ input: process.stdin })
lines.on('close', () => process.exit(0))
lines.on('line', (line) => {
	const { id, method, params } = JSON.parse(line)
	if (!method) return
	if (method === 'initialize') reply(id, { agentInfo: { name: 'namzu' }, promptAttachments: true, promptOptions: true, extensions: methods })
	else if (method === 'namzu/project/status') reply(id, { trusted: true })
	else if (method === 'session/new') reply(id, { sessionId: `session-${randomUUID()}` })
	else if (method === 'namzu/conversations/history') reply(id, { messages: [], partial: false })
	else if (method === 'namzu/conversations/list') reply(id, [])
	else if (method === 'namzu/providers/status') reply(id, { available: [], selected: null })
	else if (method === 'session/prompt') {
		update(params.sessionId, { kind: 'turn_ended', turnId: 't', stopReason: 'end_turn', reason: 'end_turn', result: 'Answered' })
		reply(id, { stopReason: 'end_turn', reason: 'end_turn' })
	} else if (method === 'namzu/conversations/compact') {
		summaries.set(params.sessionId, id)
	} else if (method === 'session/cancel') {
		const waiting = summaries.get(params.sessionId)
		// With no summary to stop it refuses, as the engine does for a conversation it does not hold
		// (one still being opened again after a restart).
		if (waiting === undefined) return send({ id, error: { code: -32602, message: 'No session. Create one with "session/new" first.' } })
		reply(id, null)
		send({ id: waiting, error: { code: -32603, message: 'The summary was stopped.' } })
		summaries.delete(params.sessionId)
	} else reply(id, {})
})
