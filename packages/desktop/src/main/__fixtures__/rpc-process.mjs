// Isolated transport fixture: no credentials, model, network or shell execution.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
const pending = new Map()
const harnesses = new Map()
const sessions = new Set()
const liveScopes = new Map()
const models = new Map()
const delayedDiscoveries = []
const savedKeys = new Set()
const send = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
const reply = (id, result) => send({ id, result })
const discovery = (id, kind, result) => {
	const file = process.env.FIXTURE_DELAY_DISCOVERY_FILE
	const held = file && existsSync(file) ? readFileSync(file, 'utf8') : ''
	// "<kind>:once" delays one reply, then lets every later read through.
	if (held === kind || held === `${kind}:once`) {
		if (held.endsWith(':once')) unlinkSync(file)
		delayedDiscoveries.push({ id, result })
	} else reply(id, result)
}
const releaseDiscoveries = () => {
	for (const { id, result } of delayedDiscoveries.splice(0)) reply(id, result)
}
let listCalls = 0
const methods = ['namzu/harnesses/list', 'namzu/harnesses/select', 'namzu/project/status', 'namzu/project/trust', ...(process.env.FIXTURE_NO_UNTRUST ? [] : ['namzu/project/untrust']), 'namzu/conversations/list', 'namzu/conversations/history', ...(process.env.FIXTURE_ATTACHMENT_IMAGE ? ['namzu/conversations/attachment'] : []), 'namzu/providers/status', 'namzu/providers/models', 'namzu/providers/select', ...(process.env.FIXTURE_AUTO ? ['namzu/providers/select_auto'] : []), 'namzu/jobs/list', 'namzu/jobs/read', 'namzu/jobs/stop', ...(process.env.FIXTURE_LIVE_INPUT ? ['namzu/conversations/input/status', 'namzu/conversations/input'] : []), ...(process.env.FIXTURE_LIVE_MODE ? ['namzu/session/set-permission-mode'] : []), ...(process.env.FIXTURE_QUESTION || process.env.FIXTURE_CARD_AFTER ? ['namzu/session/answer-question'] : []), ...(process.env.FIXTURE_REVOKE_BROWSER ? ['namzu/session/revoke-browser'] : []), ...(process.env.FIXTURE_AGENT_PANE ? ['namzu/browser/pane/event', 'namzu/browser/pane/state'] : []), 'namzu/conversations/rename', 'namzu/conversations/fork', ...(process.env.FIXTURE_NO_MOVE ? [] : ['namzu/conversations/move']), 'namzu/conversations/markdown', 'namzu/project/git', ...(process.env.FIXTURE_SUGGESTION !== undefined ? ['namzu/prompt-suggestion/ask'] : []), ...(process.env.FIXTURE_PR ? ['namzu/project/pr'] : []), ...(process.env.FIXTURE_MENTIONS ? ['namzu/commands/list', 'namzu/mentions/list'] : []), ...(process.env.FIXTURE_MCP ? ['namzu/mcp/servers', 'namzu/mcp/approve'] : []), ...(process.env.FIXTURE_HOOKS ? ['namzu/hooks/list'] : []), ...(process.env.FIXTURE_DECISION ? ['namzu/decision/read', 'namzu/decision/set', 'namzu/decision/test'] : []), ...(process.env.FIXTURE_DECISION_LOCAL ? ['namzu/decision/get', 'namzu/decision/get_cancel'] : []), ...(process.env.FIXTURE_DECISION_SUBSCRIPTION ? ['namzu/decision/subscriptions'] : []), ...(process.env.FIXTURE_DECISION_OFFER ? ['namzu/decision/offer', 'namzu/decision/offer_answer'] : []), ...(process.env.FIXTURE_DECISION_SETUP ? ['namzu/decision/setup', 'namzu/decision/setup_check'] : []), ...(process.env.FIXTURE_SCHEDULE ? ['jobs', 'job', 'history', 'service', 'pause', 'resume', 'run', 'delete', 'confirm/review', 'confirm'].map((name) => `namzu/schedule/${name}`) : []), ...(process.env.FIXTURE_EXTENSIONS ? ['list', 'add', 'license', 'notice', 'acknowledge', 'enable', 'disable', 'unlock', 'remove', 'grant', 'revoke', 'query', 'settings/get', 'settings/set', 'audit', 'background/get', 'background/set', 'ui', 'action', 'runner'].map((name) => `namzu/extensions/${name}`) : []), ...(process.env.FIXTURE_SEARCH ? ['namzu/conversations/search'] : []), ...(process.env.FIXTURE_NO_CHANGES ? [] : ['namzu/project/changes', 'namzu/project/diff']), 'namzu/conversations/archived', 'namzu/conversations/unarchive', ...(process.env.FIXTURE_ARCHIVE ? ['namzu/conversations/archive'] : []), ...(process.env.FIXTURE_PROVIDER_SETUP || process.env.FIXTURE_NOT_CONFIGURED_FILE ? ['connections', 'save_key', 'remove_key', 'test', 'refresh'].map((name) => `namzu/providers/${name}`) : []), ...(process.env.FIXTURE_TERMINALS ? ['status', 'create', 'list', 'attach', 'detach', 'write', 'resize', 'ack', 'kill', 'close'].map((name) => `namzu/terminal/${name}`) : []), ...(process.env.FIXTURE_ORDERED_OUTPUT ? ['namzu/terminal/ordered-output'] : []), ...(process.env.FIXTURE_CLOSE_CONSOLE ? ['namzu/terminal/close-console'] : []), ...(process.env.FIXTURE_REWIND ? ['namzu/conversations/rewind-switch'] : [])]
if (process.env.FIXTURE_TAKE_BACK) methods.push('namzu/conversations/take-back')
// The newest turns of a long conversation, and both for another folder: each says who answered.
const logReads = process.env.FIXTURE_LOG_READS
if (logReads) methods.push('namzu/conversations/recent', 'namzu/folders/history')
const said = (text) => ({ messages: [{ role: 'user', text: 'asked', messageId: 'm-asked' }, { role: 'assistant', text, messageId: 'm-told' }], partial: false })
// The person's own "!" command: the fixture runs nothing and answers with a record.
if (process.env.FIXTURE_SHELL) methods.push('namzu/shell/run', 'namzu/shell/stop')
// Giving a live message back, and summarising by hand: offered only to a test that asks for them.
if (process.env.FIXTURE_LIVE_INPUT_WITHDRAW) methods.push('namzu/conversations/input/withdraw')
if (process.env.FIXTURE_COMPACT) methods.push('namzu/conversations/compact')
if (process.env.FIXTURE_DELETE) methods.push('namzu/conversations/delete')
if (process.env.FIXTURE_REPOSITORIES) methods.push('namzu/project/repositories')
// What a project carries besides its own folder, and its brief: taken as the engine takes them.
if (process.env.FIXTURE_PROJECT_TOLD) methods.push('namzu/project/folders', 'namzu/project/context')
if (process.env.FIXTURE_BRANCHES) methods.push('namzu/project/branches', 'namzu/project/switch-branch')
if (process.env.FIXTURE_BRANCHES === 'base') methods.push('namzu/project/worktree-base')
// Bringing over another program's setup: everything asked for is written.
if (process.env.FIXTURE_IMPORT) methods.push('namzu/import/detect', 'namzu/import/apply')
if (process.env.FIXTURE_DELETE_ARCHIVED) methods.push('namzu/conversations/delete_archived')
if (process.env.FIXTURE_COMPUTER_SESSION) methods.push('namzu/computer/session')
// The development servers the person runs from the Browser pane: the conversations with one running.
if (process.env.FIXTURE_DEV_SERVERS) methods.push('namzu/dev-servers/list', 'namzu/dev-servers/run', 'namzu/dev-servers/stop', 'namzu/dev-servers/log')
if (process.env.FIXTURE_DEV_SERVER_FIND) methods.push('namzu/dev-servers/detect', 'namzu/dev-servers/add')
if (process.env.FIXTURE_DEV_SERVER_REST) methods.push('namzu/dev-servers/rest', 'namzu/dev-servers/wake')
const serving = new Set()
// Sessions whose conversation runs on Auto; a model picked by hand removes it.
const autoSessions = new Set()
// Questions the agent put to the person and has not heard an answer to: engine id -> the prompt that waits.
const questions = new Map()
// The agent's browser asking for a tab of the app's Browser pane: the answers it got, by request id.
const paneAnswers = new Map()
let paneTurn
// The engine's own requests to the app during a reply: what it was answered, by request id.
const hostAnswers = new Map()
let hostTurn
// A starting engine that tells conversations before it answers anything: the one the app named, or
// one of another name.
for (const { sessionId = process.env.NAMZU_FIRST_READ, history } of JSON.parse(process.env.FIXTURE_FIRST_READ ?? '[]'))
	if (sessionId) send({ method: 'namzu/first-read', params: { sessionId, history } })
const lines = createInterface({ input: process.stdin })
lines.on('close', () => process.exit(0))
lines.on('line', (line) => {
	const frame = JSON.parse(line)
	const { id, method, params } = frame
	if (method && process.env.FIXTURE_REQUEST_LOG) appendFileSync(process.env.FIXTURE_REQUEST_LOG, `${JSON.stringify({ method, params })}\n`)
	if (!method && process.env.FIXTURE_AGENT_PANE && typeof id === 'string' && id.startsWith('pane_')) {
		paneAnswers.set(id, frame.error ? { error: frame.error } : { result: frame.result })
		if (paneAnswers.size === 4 && paneTurn) {
			const text = JSON.stringify(Object.fromEntries([...paneAnswers].sort()))
			send({ method: 'session/update', params: { sessionId: paneTurn.sessionId, update: { kind: 'agent_message_chunk', text } } })
			send({ method: 'session/update', params: { sessionId: paneTurn.sessionId, update: { kind: 'turn_ended', stopReason: 'end_turn' } } })
			reply(paneTurn.id, { stopReason: 'end_turn' })
			paneTurn = undefined
		}
		return
	}
	if (!method && typeof id === 'string' && id.startsWith('host_') && hostTurn) {
		hostAnswers.set(id, frame.error ? { error: frame.error.message } : frame.result)
		if (hostAnswers.size === hostTurn.count) {
			const text = JSON.stringify([...hostAnswers].sort(([a], [b]) => a.localeCompare(b)).map(([, answer]) => answer))
			send({ method: 'session/update', params: { sessionId: hostTurn.sessionId, update: { kind: 'agent_message_chunk', text } } })
			if (process.env.FIXTURE_CARD_AFTER) {
				// A card asked while the reply still runs that the app shows once it is over.
				const requestId = `after-${hostTurn.id}`
				questions.set(requestId, { sessionId: hostTurn.sessionId })
				send({ method: 'namzu/session/question', params: { sessionId: hostTurn.sessionId, requestId, question: JSON.parse(process.env.FIXTURE_CARD_AFTER) } })
			}
			send({ method: 'session/update', params: { sessionId: hostTurn.sessionId, update: { kind: 'turn_ended', stopReason: 'end_turn' } } })
			reply(hostTurn.id, { stopReason: 'end_turn' })
			hostTurn = undefined
		} else hostTurn.next()
		return
	}
	if (!method && typeof id === 'string' && id.startsWith('server_')) {
		if (process.env.FIXTURE_REQUEST_LOG) appendFileSync(process.env.FIXTURE_REQUEST_LOG, `${JSON.stringify({ method: 'answered', params: frame.result })}\n`)
		return
	}
	if (!method) {
		const prompt = pending.get(id)
		if (!prompt) return
		pending.delete(id)
		const scope = liveScopes.get(prompt.sessionId)
		if (scope) {
			if (process.env.FIXTURE_LIVE_INPUT_DELIVERY_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_DELIVERY_FILE))
				for (const item of scope.inputs.values()) item.status = 'delivered'
			scope.available = false
		}
		// As the engine sends a finished command: the view holds what it printed, the facts what it ran.
		if (prompt.command) send({ method: 'session/update', params: { sessionId: prompt.sessionId, update: { kind: 'tool_call', toolCallId: `${id}-command`, title: 'Bash', status: 'completed', view: { kind: 'terminal', output: prompt.printed }, facts: { kind: 'command', command: prompt.command, ...(prompt.background ? { background: true } : {}) } } } })
		send({ method: 'session/update', params: { sessionId: prompt.sessionId, update: { kind: 'agent_message_chunk', text: frame.result.outcome === 'approve' ? 'Approved answer' : frame.result.outcome === 'approve_all' ? 'Approved for the conversation' : frame.result.feedback ? `Declined: ${frame.result.feedback}` : 'Declined answer' } } })
		send({ method: 'session/update', params: { sessionId: prompt.sessionId, update: { kind: 'turn_ended', stopReason: 'end_turn' } } })
		reply(prompt.id, { stopReason: 'end_turn' })
	} else if (method === 'initialize') reply(id, { agentInfo: { name: 'namzu' }, promptAttachments: process.env.FIXTURE_NO_ATTACHMENTS ? undefined : true, promptReplaces: process.env.FIXTURE_TAKE_BACK || process.env.FIXTURE_REWIND ? true : undefined, promptPasted: process.env.FIXTURE_PROMPT_PASTED ? true : undefined, promptCommands: process.env.FIXTURE_MENTIONS ? true : undefined, promptOptions: process.env.FIXTURE_NO_OPTIONS ? undefined : true, promptPermissionModes: process.env.FIXTURE_PERMISSION_MODES === undefined ? undefined : JSON.parse(process.env.FIXTURE_PERMISSION_MODES), extensions: process.env.FIXTURE_INCOMPATIBLE ? [] : methods })
	else if (method === 'namzu/project/folders' && process.env.FIXTURE_PROJECT_TOLD) reply(id, { folders: params.folders, whole: true })
	else if (method === 'namzu/project/context' && process.env.FIXTURE_PROJECT_TOLD) reply(id, {})
	else if (method === 'namzu/dev-servers/list') {
		// A folder that is not trusted, or names no server, has nothing to show.
		if (process.env.FIXTURE_DEV_SERVERS === 'none') { reply(id, null); return }
		const up = serving.has(params.sessionId)
		reply(id, { servers: [{ name: 'web', port: 4173, url: 'http://localhost:4173', state: up ? 'running' : 'stopped', attempt: up ? 1 : 0, ...(up ? { live: true, jobId: 'job-web', log: true } : {}) }], jobs: up ? [{ jobId: 'job-web', name: 'web', url: 'http://localhost:4173' }] : [] })
	} else if (method === 'namzu/dev-servers/rest') {
		const rested = serving.delete(params.sessionId) ? [{ name: 'web', port: 4173, digest: 'd1', approved: true }] : []
		reply(id, { servers: rested })
	} else if (method === 'namzu/dev-servers/wake') {
		const started = process.env.FIXTURE_DEV_SERVER_REST !== 'refuses'
		if (started) serving.add(params.sessionId)
		reply(id, { started })
	} else if (method === 'namzu/dev-servers/log') {
		reply(id, null)
	} else if (method === 'namzu/dev-servers/detect') {
		reply(id, { candidates: [{ name: 'dev', command: 'pnpm run dev', port: 5173, framework: 'Vite' }] })
	} else if (method === 'namzu/dev-servers/add') {
		reply(id, params.name === 'dev' ? { ok: true } : { ok: false, reason: 'write-failed' })
	} else if (method === 'namzu/dev-servers/run') {
		serving.add(params.sessionId)
		reply(id, {})
		// The question its run needs belongs to no reply.
		send({ id: `server_${params.sessionId}`, method: 'session/request_permission', params: { sessionId: params.sessionId, outsideTurn: true, toolCalls: [{ id: 'server-call', name: 'bash', input: { command: 'node server.js' }, isDestructive: false }] } })
	} else if (method === 'namzu/dev-servers/stop') {
		serving.delete(params.sessionId)
		reply(id, {})
	} else if (method === 'namzu/jobs/list' && process.env.FIXTURE_DEV_SERVERS)
		reply(id, serving.has(params.sessionId) ? [{ id: 'job-web', status: 'running', command: 'node server.js', startedAt: 1 }, ...(process.env.FIXTURE_OTHER_JOB ? [{ id: 'job-other', status: 'running', command: 'node watch.js', startedAt: 2 }] : [])] : [])
	else if (method === 'namzu/harnesses/list' || method === 'namzu/harnesses/select') {
		if (method.endsWith('/select')) {
			if (process.env.FIXTURE_ENFORCE_PROVIDER_BINDING && !sessions.has(params.sessionId)) {
				send({ id, error: { code: -32603, message: 'This conversation is not published by this connection.' } }); return
			}
			if (harnesses.get(params.sessionId) !== params.engine) {
				const defaultModel = process.env.FIXTURE_DEFAULT_MODEL_FILE && existsSync(process.env.FIXTURE_DEFAULT_MODEL_FILE)
					? readFileSync(process.env.FIXTURE_DEFAULT_MODEL_FILE, 'utf8') : `${params.engine}-default`
				models.set(params.sessionId, defaultModel)
			}
			harnesses.set(params.sessionId, params.engine)
		}
		const result = {
			selected: harnesses.get(params.sessionId) ?? 'namzu', locked: false,
			engines: ['namzu', 'codex-cli', 'claude-code'].map((id) => ({ id, label: id, available: true })),
		}
		if (method.endsWith('/select')) { reply(id, result); releaseDiscoveries() }
		else discovery(id, 'harness', result)
	}
	else if (method === 'namzu/project/status') reply(id, { cwd: process.cwd(), trusted: !(process.env.FIXTURE_UNTRUSTED_FILE && existsSync(process.env.FIXTURE_UNTRUSTED_FILE)), ...(process.env.FIXTURE_CHECKOUT ? { conversationWorktrees: true } : {}), ...(process.env.FIXTURE_WORKTREE_MANAGEMENT ? { worktreeManagement: true } : {}) })
	else if (method === 'namzu/project/untrust') {
		if (process.env.FIXTURE_UNTRUST_FAILS) send({ id, error: { code: -32603, message: 'The isolated fixture could not update trust.' } })
		else reply(id, process.env.FIXTURE_STILL_TRUSTED_BY ? { cwd: params.cwd, removed: true, trusted: true, stillTrustedBy: process.env.FIXTURE_STILL_TRUSTED_BY } : { cwd: params.cwd, removed: true, trusted: false })
	}
	else if (method === 'namzu/mentions/list') reply(id, JSON.parse(process.env.FIXTURE_MENTIONS))
	else if (method === 'namzu/commands/list') reply(id, { commands: [], ...(process.env.FIXTURE_INIT ? { init: true } : {}) })
	else if (method === 'namzu/providers/connections') reply(id, { providers: ['openai', 'anthropic'].map((provider) => ({ id: provider, label: provider, state: savedKeys.has(provider) ? 'connected' : 'not-connected', ...(savedKeys.has(provider) ? { how: 'saved-key' } : {}), canSaveKey: true, hasSavedKey: savedKeys.has(provider), secret: 'MUST_NOT_REACH_THE_WINDOW' })) })
	else if (method === 'namzu/providers/save_key') { if (typeof params.apiKey !== 'string' || !params.apiKey.trim()) send({ id, error: { code: -32603, message: 'Paste an API key.' } }); else { savedKeys.add(params.provider); reply(id, { saved: true }) } }
	else if (method === 'namzu/providers/remove_key') { savedKeys.delete(params.provider); reply(id, { removed: true }) }
	else if (method === 'namzu/providers/test') reply(id, { status: !savedKeys.has(params.provider) ? 'missing' : params.provider === 'anthropic' ? 'rejected' : params.provider === 'google' ? 'unchecked' : 'ok', ...(params.provider === 'google' ? { cause: 'quota' } : {}) })
	else if (method === 'namzu/providers/refresh') { if (process.env.FIXTURE_NOT_CONFIGURED_FILE && !process.env.FIXTURE_REFRESH_KEEPS_FAILING) { try { unlinkSync(process.env.FIXTURE_NOT_CONFIGURED_FILE) } catch {} }; reply(id, { refreshed: true }) }
	else if (method === 'namzu/conversations/list') { listCalls += 1; const later = listCalls > 1 && process.env.FIXTURE_LIST_ROWS_LATER; reply(id, later ? JSON.parse(later) : process.env.FIXTURE_LIST_ROWS ? JSON.parse(process.env.FIXTURE_LIST_ROWS) : []) }
	else if (method === 'namzu/conversations/rename') reply(id, { title: params.title || 'Derived title' })
	else if (method === 'namzu/conversations/fork') reply(id, { id: `fork-${randomUUID()}`, title: 'Forked conversation (fork)', ...(params.userOrdinal !== undefined ? { replied: false } : {}) })
	else if (method === 'namzu/conversations/archived') reply(id, process.env.FIXTURE_ARCHIVED_ROWS ? JSON.parse(process.env.FIXTURE_ARCHIVED_ROWS) : [])
	else if (method === 'namzu/jobs/list' && process.env.FIXTURE_ARCHIVE) reply(id, [])
	else if (method === 'namzu/conversations/move') {
		if (process.env.FIXTURE_MOVE === 'fail') send({ id, error: { code: -32603, message: 'The other folder could not be written.' } })
		else reply(id, { id: `moved-${randomUUID()}`, title: params.sessionId === 'runtime-saved' ? 'Saved title' : 'Moved conversation' })
	}
	else if (method === 'namzu/conversations/archive') reply(id, process.env.FIXTURE_ARCHIVE === 'missing' || (process.env.FIXTURE_ARCHIVE === 'missing-unsaved' && params.sessionId !== 'runtime-saved') ? { sessionId: params.sessionId, archived: false, missing: true } : { sessionId: params.sessionId, archived: true })
	else if (method === 'namzu/conversations/unarchive') reply(id, { id: params.sessionId, title: 'Restored title', updatedAt: '2026-10-05T00:00:00.000Z' })
	else if (method === 'namzu/conversations/markdown') reply(id, { markdown: '# Exported', truncated: false })
	else if (method === 'namzu/project/pr') reply(id, JSON.parse(process.env.FIXTURE_PR))
	else if (method === 'namzu/mcp/servers') {
		if (process.env.FIXTURE_IDLE_QUESTION && sessions.size > 0) {
			const sessionId = [...sessions].at(-1)
			const requestId = `idle-question-${id}`
			questions.set(requestId, { sessionId })
			send({ method: 'namzu/session/question', params: {
				sessionId,
				requestId,
				question: JSON.parse(process.env.FIXTURE_IDLE_QUESTION),
			} })
		}
		reply(id, JSON.parse(process.env.FIXTURE_MCP))
	}
	else if (method === 'namzu/hooks/list') reply(id, JSON.parse(process.env.FIXTURE_HOOKS))
	else if (method === 'namzu/decision/read' || method === 'namzu/decision/set') reply(id, JSON.parse(process.env.FIXTURE_DECISION))
	else if (method === 'namzu/decision/test') reply(id, { ok: true, uncalibrated: process.env.FIXTURE_DECISION_UNCALIBRATED === '1', text: process.env.FIXTURE_DECISION_UNCALIBRATED === '1' ? 'Connected, but this server returns no probabilities, so decisions stay with the rules.' : 'Connected · 120 ms' })
	else if (method === 'namzu/decision/offer') reply(id, { due: process.env.FIXTURE_DECISION_OFFER === 'due' })
	else if (method === 'namzu/decision/offer_answer') reply(id, { ok: true })
	else if (method === 'namzu/decision/setup') reply(id, JSON.parse(process.env.FIXTURE_DECISION_SETUP))
	else if (method === 'namzu/decision/setup_check') reply(id, { state: 'ready', ok: true, text: 'Ready: Kev 4B on this computer, answers in about 50 ms.' })
	else if (method === 'namzu/decision/get_cancel') reply(id, { cancelled: false })
	else if (method === 'namzu/import/apply') reply(id, { imported: params.choices, failed: [] })
	else if (method === 'namzu/decision/get' && process.env.FIXTURE_DECISION_HANG) {
		// A download that has not finished: no answer.
	}
	else if (method === 'namzu/decision/get') {
		send({ method: 'namzu/decision/progress', params: { id: params.id, percent: 42, completedBytes: 1134000000, totalBytes: 2700000000 } })
		send({ method: 'namzu/decision/progress', params: { id: params.id, percent: 'many' } })
		reply(id, { ok: true, name: 'kev:4b-q4_K_M', text: 'Downloaded Kev 4B (2.7 GB).' })
	}
	else if (method.startsWith('namzu/schedule/')) reply(id, JSON.parse(process.env.FIXTURE_SCHEDULE)[method.slice('namzu/schedule/'.length)])
	else if (method === 'namzu/extensions/list') reply(id, JSON.parse(process.env.FIXTURE_EXTENSIONS))
	else if (method.startsWith('namzu/extensions/')) {
		if (method === 'namzu/extensions/enable') send({ method: 'namzu/extensions/state', params: { id: params.id, state: 'running', indicator: { level: 'ok', label: 'Recorder is counting.' }, since: 1 } })
		reply(id, { echo: method, params })
	}
	else if (method === 'namzu/mcp/approve') reply(id, { approved: params.servers.map((server) => server.name) })
	else if (method === 'namzu/conversations/delete') reply(id, { sessionId: params.sessionId, deleted: process.env.FIXTURE_DELETE !== 'refuse' })
	else if (method === 'namzu/conversations/delete_archived') reply(id, process.env.FIXTURE_DELETE_ARCHIVED === 'restored' ? { sessionId: params.sessionId, deleted: false, reason: 'notArchived' } : { sessionId: params.sessionId, deleted: true })
	else if (method === 'namzu/conversations/search') reply(id, JSON.parse(process.env.FIXTURE_SEARCH))
	else if (method === 'namzu/prompt-suggestion/ask') {
		if (process.env.FIXTURE_SUGGESTION_LOG) appendFileSync(process.env.FIXTURE_SUGGESTION_LOG, `${JSON.stringify(params)}\n`)
		reply(id, process.env.FIXTURE_SUGGESTION === '' ? null : process.env.FIXTURE_SUGGESTION)
	}
	else if (method === 'namzu/project/git') reply(id, process.env.FIXTURE_NO_GIT ? null : { branch: 'main', subject: 'Initial commit' })
	else if (method === 'namzu/project/repositories') reply(id, { repositories: JSON.parse(process.env.FIXTURE_REPOSITORIES) })
	else if (method === 'namzu/project/worktree-base') reply(id, { commit: 'abc123', startsFrom: 'origin/main' })
	else if (method === 'namzu/project/branches') reply(id, { current: 'main', commit: 'abc123', branches: [{ name: 'main' }], truncated: false, uncommitted: 0 })
	else if (method === 'namzu/project/changes') reply(id, process.env.FIXTURE_CHANGES ? JSON.parse(process.env.FIXTURE_CHANGES) : { files: [{ path: 'a.ts', status: 'modified', added: 2, removed: 1 }], truncated: false })
	else if (method === 'namzu/project/diff') reply(id, process.env.FIXTURE_DIFF ? JSON.parse(process.env.FIXTURE_DIFF) : { before: 'old\n', after: 'new\n', binary: false, truncated: false })
	else if (method === 'namzu/conversations/recent' && logReads) reply(id, logReads === 'short' ? null : said('newest'))
	else if (method === 'namzu/folders/history' && logReads) {
		if (logReads === 'refused') send({ id, error: { code: -32603, message: 'Trust this folder before opening its conversations.' } })
		else reply(id, params.recent && logReads === 'short' ? null : said(params.recent ? 'newest from another' : 'whole from another'))
	}
	else if (method === 'namzu/conversations/history' && logReads) reply(id, said('whole from its own'))
	else if (method === 'namzu/conversations/history') {
		if (params.archived === true) reply(id, { messages: [{ role: 'assistant', text: 'Archived reply' }], partial: false })
		else if (params.archived === false) reply(id, { messages: [{ role: 'assistant', text: 'Older reply' }], partial: false, conversation: { title: 'Older conversation', updatedAt: '2026-10-01T00:00:00.000Z' } })
		else if (process.env.FIXTURE_HISTORY_MODE === 'missing') send({ id, error: { code: -32603, message: `Conversation ${params.sessionId} was not found — load conversation history rejected` } })
		else if (process.env.FIXTURE_HISTORY_MODE === 'foreign') send({ id, error: { code: -32603, message: `Conversation ${params.sessionId} does not belong to this workspace — load conversation history rejected` } })
		else if (process.env.FIXTURE_HISTORY_MODE === 'unjournaled') send({ id, error: { code: -32603, message: 'This conversation does not belong to this project.' } })
		else if (process.env.FIXTURE_HISTORY_MODE === 'unreadable') send({ id, error: { code: -32603, message: 'The fixture journal could not be read.' } })
		else if (process.env.FIXTURE_HISTORY_MODE === 'wrong-session') send({ id, error: { code: -32603, message: 'Conversation other-session was not found — load conversation history rejected' } })
		// A conversation that grew while open: what was loaded has moved to the page before the newest.
		else if (process.env.FIXTURE_HISTORY_GROWN && params.includeForkPositions) reply(id, params.before
			? { messages: JSON.parse(process.env.FIXTURE_HISTORY_ROWS), partial: false, start: 0 }
			: { messages: [{ role: 'user', text: 'Later question', messageId: 'later', userOrdinal: 2 }], partial: true, start: 4 })
		else if (process.env.FIXTURE_HISTORY_ROWS) reply(id, { messages: JSON.parse(process.env.FIXTURE_HISTORY_ROWS), partial: false, ...(process.env.FIXTURE_HISTORY_WORK ? { work: JSON.parse(process.env.FIXTURE_HISTORY_WORK) } : {}) })
		else if (process.env.FIXTURE_FORK_PROMPT && params.sessionId === 'runtime-saved' && params.before) reply(id, {
			messages: [{ role: 'user', text: 'Old prompt', messageId: 'old-prompt', ...(params.includeForkPositions ? { userOrdinal: 1 } : {}) }],
			partial: true,
			start: 0,
		})
		else if (process.env.FIXTURE_FORK_PROMPT && params.sessionId === 'runtime-saved') reply(id, {
			messages: [{ role: 'user', text: 'Selected prompt', messageId: 'journal-prompt', ...(params.includeForkPositions ? { userOrdinal: 2 } : {}) }],
			partial: false,
		})
		else reply(id, { messages: [], partial: process.env.FIXTURE_HISTORY_MODE === 'partial', ...(process.env.FIXTURE_HISTORY_USAGE ? { usage: JSON.parse(process.env.FIXTURE_HISTORY_USAGE) } : {}) })
	}
	else if (method === 'namzu/conversations/rewind-switch') reply(id, {})
	else if (method === 'namzu/conversations/attachment') {
		const picture = JSON.parse(process.env.FIXTURE_ATTACHMENT_IMAGE)
		if (params.index !== 0 || params.messageId !== 'journal-1') send({ id, error: { code: -32603, message: 'This attachment is unavailable.' } })
		else reply(id, picture)
	}
	else if (method === 'namzu/providers/select_auto') {
		if (process.env.FIXTURE_AUTO === 'refuse') { send({ id, error: { code: -32603, message: 'Auto is not set up. It needs a routing block in your user config.' } }); return }
		autoSessions.add(params.sessionId)
		reply(id, { selected: true })
	}
	else if ((method === 'namzu/providers/status' || method === 'namzu/providers/models' || method === 'namzu/providers/settings') && process.env.FIXTURE_NOT_CONFIGURED_FILE && existsSync(process.env.FIXTURE_NOT_CONFIGURED_FILE)) {
		// A discovery that missed the sign-in keeps answering this until it is told to look again.
		send({ id, error: { code: -32603, message: readFileSync(process.env.FIXTURE_NOT_CONFIGURED_FILE, 'utf8') || 'This provider is not configured. Set it up in Namzu first.' } })
	}
	else if (method === 'namzu/providers/status' || method === 'namzu/providers/select') {
		if (process.env.FIXTURE_ENFORCE_PROVIDER_BINDING && params?.sessionId && !sessions.has(params.sessionId)) {
			 send({ id, error: { code: -32603, message: 'This conversation is not published by this connection.' } }); return
		}
		const engine = harnesses.get(params?.sessionId)
		if (method.endsWith('/status') && process.env.FIXTURE_REJECT_METADATA_FILE && existsSync(process.env.FIXTURE_REJECT_METADATA_FILE)) {
			if (readFileSync(process.env.FIXTURE_REJECT_METADATA_FILE, 'utf8') === 'empty') reply(id, { available: [], selected: null })
			else send({ id, error: { code: -32603, message: 'The isolated fixture could not read this engine’s model metadata.' } })
			return
		}
		if (method.endsWith('/select')) {
			if (process.env.FIXTURE_REJECT_SELECTION_FILE && existsSync(process.env.FIXTURE_REJECT_SELECTION_FILE)) {
				send({ id, error: { code: -32603, message: 'This model is no longer available. Your draft is retained.' } }); return
			}
			if ((['codex-cli', 'claude-code'].includes(params.provider) && engine !== params.provider) || (engine && engine !== 'namzu' && params.provider !== engine)) {
				send({ id, error: { code: -32603, message: 'Select this engine in the conversation first.' } }); return
			}
			models.set(params.sessionId, params.model)
			autoSessions.delete(params.sessionId)
			reply(id, {})
			releaseDiscoveries()
		} else discovery(id, 'provider', engine && engine !== 'namzu' ? {
			available: [{ id: engine, label: engine, defaultModel: `${engine}-default` }],
			selected: { id: engine, model: models.get(params.sessionId) },
		} : process.env.FIXTURE_LIST_PROVIDER ? {
			available: [{ id: 'fixture', label: process.env.FIXTURE_LIST_PROVIDER, defaultModel: 'fixture-default', ...(process.env.FIXTURE_IDENTITY_FILE && existsSync(process.env.FIXTURE_IDENTITY_FILE) ? { identity: readFileSync(process.env.FIXTURE_IDENTITY_FILE, 'utf8') } : {}) }],
			selected: null,
			...(process.env.FIXTURE_AUTO ? { auto: { active: autoSessions.has(params?.sessionId) } } : {}),
		} : { available: [], selected: null })
	}
	else if (method === 'namzu/providers/models' && process.env.FIXTURE_MODELS_FILE && existsSync(process.env.FIXTURE_MODELS_FILE)) {
		const content = readFileSync(process.env.FIXTURE_MODELS_FILE, 'utf8')
		if (content === 'throw') send({ id, error: { code: -32603, message: 'The isolated fixture could not list models.' } })
		else if (content === 'empty') reply(id, { models: [], notice: 'The provider catalogue could not be loaded. Refresh the list to retry.' })
		else reply(id, { models: JSON.parse(content), notice: null, ...(process.env.FIXTURE_TIMINGS ? { timings: JSON.parse(process.env.FIXTURE_TIMINGS) } : {}) })
	}
	else if (method === 'namzu/providers/models' && process.env.FIXTURE_MODELS_DELAY_MS) setTimeout(() => reply(id, { models: [{ id: 'alpha', label: 'Alpha' }], notice: null }), Number(process.env.FIXTURE_MODELS_DELAY_MS))
	else if (method === 'namzu/providers/models') reply(id, { models: [{ id: `${params.provider}-${params.sessionId ?? 'project'}`, label: 'Configured fixture model' }], notice: null })
	else if (method === 'namzu/session/set-permission-mode') {
		if (process.env.FIXTURE_LIVE_MODE_REFUSE && params.mode === 'bypass') send({ id, error: { code: -32603, message: process.env.FIXTURE_LIVE_MODE_REFUSE } })
		else reply(id, { mode: params.mode, applied: 'now' })
	}
	else if (method === 'session/load') {
		if (process.env.FIXTURE_HISTORY_MODE === 'unjournaled') { send({ id, error: { code: -32603, message: 'This conversation does not belong to this project.' } }); return }
		if (process.env.FIXTURE_REFUSE_REOPEN && (process.env.FIXTURE_REFUSE_REOPEN === 'always' || sessions.has(params.sessionId))) { send({ id, error: { code: -32602, message: `Session id "${params.sessionId}" is already open or being loaded on this connection.` } }); return }
		sessions.add(params.sessionId); reply(id, { sessionId: params.sessionId }) }
	else if (method === 'session/new') { const sessionId = `session-${randomUUID()}`; sessions.add(sessionId); reply(id, { sessionId }) }
	else if (method === 'namzu/computer/session') {
		if (params.action === 'close') sessions.delete(params.sessionId)
		reply(id, { sessionId: params.sessionId, ephemeral: process.env.FIXTURE_COMPUTER_SESSION === '1', ...(params.fullAccess === true && !process.env.FIXTURE_OLD_COMPUTER ? { fullAccess: true } : {}) })
	}
	else if (method === 'session/prompt') {
		if (process.env.FIXTURE_LIVE_INPUT) liveScopes.set(params.sessionId, { scopeId: randomUUID(), available: true, inputs: new Map() })
		if (params.prompt === 'Fail turn with fixture') { reply(id, { stopReason: 'error', history: { messages: ['PRIVATE_TURN_HISTORY_FIXTURE'] } }); return }
		if (params.prompt === 'Max tokens turn with fixture') { reply(id, { stopReason: 'max_tokens' }); return }
		if (params.prompt === 'Reject turn with fixture') { send({ id, error: { code: -32603, message: 'The isolated fixture rejected this prompt.' } }); return }
		if (params.prompt.startsWith('Never taken with fixture')) { send({ id, error: { code: -32603, message: 'The isolated fixture did not take this prompt.', data: { notSent: true } } }); return }
		if (params.prompt.startsWith('Fail with files fixture')) { reply(id, { stopReason: 'error' }); return }
		if (params.prompt === 'Stop by itself with fixture') { reply(id, { stopReason: 'cancelled', reason: 'cancelled' }); return }
		if (params.prompt === 'Stop by itself streamed with fixture') {
			send({ method: 'session/update', params: { sessionId: params.sessionId, update: { kind: 'turn_ended', stopReason: 'cancelled', reason: 'aborted' } } })
			reply(id, { stopReason: 'cancelled', reason: 'aborted' }); return
		}
		if (params.prompt === 'Pause turn with fixture') { reply(id, { stopReason: 'cancelled', reason: 'paused' }); return }
		if (params.prompt === 'Provider pause with fixture') {
			send({ method: 'session/update', params: { sessionId: params.sessionId, update: { kind: 'turn_ended', stopReason: 'cancelled', reason: 'paused', error: 'zen — could not reach the provider: model "opaque-model-one": request timed out' } } })
			reply(id, { stopReason: 'cancelled', reason: 'paused' }); return
		}
		if (params.prompt === 'Break connection') { process.exit(0); return }
		if (params.prompt.startsWith('Move into a worktree')) {
			// The agent asked for a worktree; a reply that does not end well asks for nothing.
			// It may ask for its own conversation to be archived in the same reply.
			if (params.prompt.includes('and archive'))
				send({ id: 'move_archive', method: 'namzu/app/act', params: { sessionId: params.sessionId, action: 'archive', conversationId: 'self' } })
			send({ method: 'namzu/conversations/worktree-requested', params: { sessionId: params.sessionId } })
			reply(id, { stopReason: params.prompt.endsWith('then fail') ? 'error' : 'end_turn' }); return
		}
		if (params.prompt === '\u0001worktree-moved') {
			// The turn that goes on there is refused, ends in an error, or works until it is stopped.
			if (process.env.FIXTURE_WORKTREE_WAKE === 'refuse') send({ id, error: { code: -32603, message: 'The isolated fixture rejected this prompt.' } })
			else if (process.env.FIXTURE_WORKTREE_WAKE === 'hang') {
				pending.set(`wake-${id}`, { id, sessionId: params.sessionId })
				send({ method: 'session/update', params: { sessionId: params.sessionId, update: { kind: 'agent_message_chunk', text: 'Going on.' } } })
			} else reply(id, { stopReason: process.env.FIXTURE_WORKTREE_WAKE === 'error' ? 'error' : 'end_turn' })
			return
		}
		if (process.env.FIXTURE_HOST_REQUESTS) {
			const requests = JSON.parse(process.env.FIXTURE_HOST_REQUESTS)
			hostAnswers.clear()
			// One after the other, as a reply's own steps go: the next leaves once the last is answered.
			hostTurn = { id, sessionId: params.sessionId, count: requests.length, next: () => {
				const index = hostAnswers.size
				send({ id: `host_${index}`, method: requests[index].method, params: { sessionId: params.sessionId, ...requests[index].params } })
			} }
			hostTurn.next()
			return
		}
		if (process.env.FIXTURE_AGENT_PANE && params.prompt === 'Browse with fixture') {
			// The agent's browser asks for its tab, calls the page, asks as a conversation it does not have,
			// and closes the tab: the answers come back in the reply.
			paneTurn = { id, sessionId: params.sessionId }
			send({ id: 'pane_1', method: 'namzu/browser/pane/open', params: { sessionId: params.sessionId, rules: { deny: ['bad.example'] } } })
			send({ id: 'pane_2', method: 'namzu/browser/pane/cdp', params: { sessionId: params.sessionId, tabId: 'tab-1', method: 'Page.enable' } })
			send({ id: 'pane_3', method: 'namzu/browser/pane/open', params: { sessionId: 'not-a-conversation' } })
			send({ id: 'pane_4', method: 'namzu/browser/pane/close', params: { sessionId: params.sessionId, tabId: 'tab-1' } })
			return
		}
		if (process.env.FIXTURE_TAKE_BACK) {
			// A reply that has only thought so far: no words, no action, nothing asked.
			pending.set(`silent-${params.sessionId}-${id}`, { id, sessionId: params.sessionId })
			send({ method: 'session/update', params: { sessionId: params.sessionId, update: { kind: 'agent_thought_chunk', text: 'Thinking.' } } })
			return
		}
		if (process.env.FIXTURE_QUESTION) {
			// The agent asks the person (a notification, not a permission request) and waits for the answer call.
			const requestId = `question-${params.sessionId}-${id}`
			questions.set(requestId, { id, sessionId: params.sessionId })
			send({ method: 'namzu/session/question', params: { sessionId: params.sessionId, requestId, question: JSON.parse(process.env.FIXTURE_QUESTION), ...(process.env.FIXTURE_SKILL_SAVE ? { skillSave: JSON.parse(process.env.FIXTURE_SKILL_SAVE) } : {}), ...(process.env.FIXTURE_SCHEDULE_REVIEW ? { scheduleReview: JSON.parse(process.env.FIXTURE_SCHEDULE_REVIEW) } : {}) } })
			return
		}
		const requestId = `review-${params.sessionId}-${id}`
		// A prompt of "run: <command>" or "leave running: <command>" has its reply run that command;
		// the lines after the first are what it prints.
		const command = /^(run|leave running): ([^\n]*)\n?(.*)$/s.exec(String(params.prompt))
		pending.set(requestId, { id, sessionId: params.sessionId, ...(command ? { command: command[2], printed: command[3], background: command[1] !== 'run' } : {}) })
		if (process.env.FIXTURE_COMPUTER_CALLS) {
			// Computer actions as the agent sends them: the application and, when there is one, why it is still asked about.
			const calls = JSON.parse(process.env.FIXTURE_COMPUTER_CALLS).map((call, index) => ({ id: `${requestId}-${index}`, name: 'computer_use', input: { type: 'mouse_click', at: { x: 10, y: 10 } }, isDestructive: true, ...call }))
			send({ id: requestId, method: 'session/request_permission', params: { sessionId: params.sessionId, toolCalls: calls } })
			return
		}
		send({ id: requestId, method: 'session/request_permission', params: { sessionId: params.sessionId, toolCalls: [{ id: requestId, name: 'fixture-tool', input: { prompt: params.prompt, ...(process.env.FIXTURE_ENFORCE_PROVIDER_BINDING ? { engine: harnesses.get(params.sessionId) ?? 'namzu', model: models.get(params.sessionId) } : {}), ...(params.attachments?.length ? { attachments: params.attachments } : {}) }, isDestructive: false, ...(process.env.FIXTURE_ALWAYS_ASK ? { alwaysAsk: true } : {}), ...(process.env.FIXTURE_PREVIEW ? { preview: JSON.parse(process.env.FIXTURE_PREVIEW) } : {}) }] } })
	} else if (method === 'namzu/session/revoke-browser') {
		reply(id, { revoked: true })
	} else if (method === 'namzu/session/answer-question') {
		const waiting = questions.get(params.requestId)
		if (!waiting || waiting.sessionId !== params.sessionId) { send({ id, error: { code: -32603, message: 'This question is no longer open.' } }); return }
		questions.delete(params.requestId)
		reply(id, { answered: true })
		if (waiting.id === undefined) return
		// The fixture echoes the answer it was given as the assistant's reply, so the wire shape is what is checked.
		send({ method: 'session/update', params: { sessionId: waiting.sessionId, update: { kind: 'agent_message_chunk', text: `Answer: ${JSON.stringify(params.answer)}` } } })
		send({ method: 'session/update', params: { sessionId: waiting.sessionId, update: { kind: 'turn_ended', stopReason: 'end_turn' } } })
		reply(waiting.id, { stopReason: 'end_turn' })
	} else if (method === 'session/cancel') {
		const scope = liveScopes.get(params.sessionId)
		if (scope) scope.available = false
		for (const [requestId, waiting] of questions) {
			if (waiting.sessionId !== params.sessionId) continue
			questions.delete(requestId)
			send({ method: 'namzu/session/question-closed', params: { sessionId: params.sessionId, requestId } })
			reply(waiting.id, { stopReason: 'cancelled' })
		}
		for (const [requestId, prompt] of pending) {
			if (prompt.sessionId !== params.sessionId) continue
			// The engine stopped waiting but the reply is still being wound up.
			if (process.env.FIXTURE_CANCEL_KEEPS_PROMPT) continue
			pending.delete(requestId)
			reply(prompt.id, { stopReason: 'cancelled' })
		}
		reply(id, {})
	} else if (method === 'namzu/conversations/take-back') {
		if (process.env.FIXTURE_TAKE_BACK === 'lost') process.exit(0)
		if (process.env.FIXTURE_TAKE_BACK === 'refuse') send({ id, error: { code: -32603, message: 'The isolated fixture kept the message.' } })
		else reply(id, {})
	} else if (method === 'namzu/shell/run') {
		reply(id, { record: `<shell-input>${params.command}</shell-input>\n<shell-output></shell-output>\n<shell-exit>exit 0</shell-exit>`, interrupted: false })
	} else if (method === 'namzu/shell/stop') {
		reply(id, {})
	} else if (method === 'namzu/conversations/checkout') {
		if (process.env.FIXTURE_CHECKOUT === 'fail') send({ id, error: { code: -32603, message: 'The isolated fixture has no room for a worktree.' } })
		else reply(id, JSON.parse(process.env.FIXTURE_CHECKOUT))
	} else if (method === 'namzu/conversations/input/status') {
		const scope = liveScopes.get(params.sessionId)
		if (params.scopeId && (!scope || params.scopeId !== scope.scopeId)) { send({ id, error: { code: -32602, message: 'Unknown live input scope.' } }); return }
		if (scope?.inputs.size && process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) && readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') === 'lost-ack-and-status') { send({ id, error: { code: -32603, message: 'Status unavailable in isolated fixture.' } }); return }
		const closed = process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) && readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') === 'closed'
		const mode = process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) ? readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') : ''
		// The first read sees an open scope; the engine closes it before the second.
		const closesAfterFirst = mode === 'closes-after-first-status' && scope && (scope.reads = (scope.reads ?? 0) + 1) > 1
		if (closesAfterFirst) scope.available = false
		// The reply ends in the same moment the first read is answered.
		if (mode === 'settles-on-status' && scope && !scope.settled) {
			scope.settled = true
			for (const [requestId, prompt] of pending) {
				if (prompt.sessionId !== params.sessionId) continue
				pending.delete(requestId)
				reply(prompt.id, { stopReason: 'end_turn' })
			}
		}
		reply(id, scope ? { available: scope.available && !closed, scopeId: scope.scopeId, inputs: [...scope.inputs.values()] } : { available: false, inputs: [] })
	} else if (method === 'namzu/conversations/input') {
		const scope = liveScopes.get(params.sessionId)
		if (!scope?.available || scope.scopeId !== params.scopeId) { send({ id, error: { code: -32602, message: 'Live input scope is closed.' } }); return }
		if (process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) && readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') === 'reject-before-admit') { send({ id, error: { code: -32603, message: 'Input refused before admission.' } }); return }
		const previous = scope.inputs.get(params.inputId)
		if (previous && previous.prompt !== params.prompt) { send({ id, error: { code: -32602, message: 'Live input ID was reused for different text.' } }); return }
		if (!previous) scope.inputs.set(params.inputId, { id: params.inputId, prompt: params.prompt, status: 'pending' })
		if (process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) && readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') === 'lost-ack-and-status') { send({ id, error: { code: -32603, message: 'ACK lost in isolated fixture.' } }); return }
		const inputMode = process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) ? readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') : ''
		// The engine says the model has the message, with the reply still running: after the answer
		// to the send, or ahead of it.
		const taken = () => {
			scope.inputs.get(params.inputId).status = 'delivered'
			send({ method: 'namzu/session/turn-notice', params: { sessionId: params.sessionId, kind: 'input-delivered', scopeId: scope.scopeId, inputIds: [params.inputId] } })
		}
		if (inputMode === 'taken-before-ack') taken()
		reply(id, { accepted: true, scopeId: scope.scopeId, inputId: params.inputId })
		if (inputMode === 'taken-after-ack') taken()
	} else if (method === 'namzu/conversations/input/withdraw') {
		const scope = liveScopes.get(params.sessionId)
		if (!scope?.available || scope.scopeId !== params.scopeId) { send({ id, error: { code: -32602, message: 'Live input scope is closed.' } }); return }
		const mode = process.env.FIXTURE_LIVE_INPUT_MODE_FILE && existsSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE) ? readFileSync(process.env.FIXTURE_LIVE_INPUT_MODE_FILE, 'utf8') : ''
		if (mode === 'withdraw-fails') { send({ id, error: { code: -32603, message: 'Withdraw refused by the isolated fixture.' } }); return }
		const entry = scope.inputs.get(params.inputId)
		// The model took it in just before the request to have it back arrived.
		if (mode === 'read-before-withdraw' && entry) entry.status = 'delivered'
		if (!entry || entry.status !== 'pending') { reply(id, { withdrawn: false }); return }
		scope.inputs.delete(params.inputId)
		reply(id, { withdrawn: true })
	} else if (method === 'namzu/conversations/compact') {
		if (process.env.FIXTURE_COMPACT === 'fail') send({ id, error: { code: -32603, message: 'The isolated fixture could not summarise.' } })
		else reply(id, JSON.parse(process.env.FIXTURE_COMPACT))
	} else if (method === 'test/pid') {
		reply(id, process.pid)
	} else if (method === 'test/coded') {
		send({ id, error: { code: -32603, message: 'No LLM provider is available on this machine.', data: { code: 'no-provider' } } })
	} else if (method === 'test/echo') {
		const bytes = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id, result: 'Türkçe 🧪' })}\n`)
		const split = bytes.indexOf(Buffer.from('ü')) + 1
		process.stdout.write(bytes.subarray(0, split), () => process.stdout.write(bytes.subarray(split)))
	} else if (method === 'test/malformed') process.stdout.write('invalid-json\n')
	else if (method === 'namzu/pals/computer/start') send({ id, error: { code: -32603, message: 'A local Docker engine running Linux containers and the image are required. Synthetic token=SECRET_DIAGNOSTIC_FIXTURE and private prompt payload must not be retained.' } })
	else if (method === 'test/exit') process.exit(0)
	else if (method === 'test/signal') process.kill(process.pid, 'SIGTERM')
	else if (method === 'test/wait') { /* pending until transport closes */ }
	else reply(id, {})
})
