// Isolated transport fixture: a prompt whose text is "Fail before start" is refused by the engine
// before its turn begins (the Windows lease claim), so nothing is recorded; any other prompt answers.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

const methods = ['namzu/project/status', 'namzu/project/trust', 'namzu/conversations/list', 'namzu/conversations/history', 'namzu/providers/status', 'namzu/providers/select', 'namzu/jobs/list', 'namzu/jobs/read', 'namzu/jobs/stop']
const sessions = new Map()
const send = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
const reply = (id, result) => send({ id, result })
const update = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } })
const lines = createInterface({ input: process.stdin })
lines.on('close', () => process.exit(0))
lines.on('line', (line) => {
	const { id, method, params } = JSON.parse(line)
	if (!method) return
	if (method === 'initialize') reply(id, { agentInfo: { name: 'namzu' }, promptAttachments: true, promptOptions: true, extensions: methods })
	else if (method === 'namzu/project/status') reply(id, { trusted: true })
	else if (method === 'session/new') {
		const sessionId = `session-${randomUUID()}`
		sessions.set(sessionId, { messages: [] })
		reply(id, { sessionId })
	} else if (method === 'namzu/conversations/history') reply(id, { messages: sessions.get(params.sessionId)?.messages ?? [], partial: false })
	else if (method === 'namzu/conversations/list') reply(id, [])
	else if (method === 'namzu/providers/status') reply(id, { available: [], selected: null })
	else if (method === 'session/prompt') {
		if (params.prompt === 'Fail before start') {
			send({ id, error: { code: -32603, message: "EPERM: operation not permitted, rename 'session.lease'", data: { notSent: true } } })
			return
		}
		const session = sessions.get(params.sessionId)
		session.messages.push({ role: 'user', text: params.prompt })
		update(params.sessionId, { kind: 'agent_message', turnId: 't', messageId: 'a', status: 'completed', stopReason: 'end_turn', content: 'Answered' })
		update(params.sessionId, { kind: 'turn_ended', turnId: 't', stopReason: 'end_turn', reason: 'end_turn', result: 'Answered' })
		reply(id, { stopReason: 'end_turn', reason: 'end_turn' })
	} else reply(id, {})
})
