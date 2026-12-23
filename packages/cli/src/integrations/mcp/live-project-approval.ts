import { statSync } from 'node:fs'
import { relative } from 'node:path'

import { customisationLocked } from '../../config/customisation-lock.js'
import {
	answerFolderEntries,
	folderEntryTitle,
	readFolderEntries,
} from '../../config/folder-entries.js'
import {
	loadConfig,
	loadConfigWithProvenance,
	pendingProjectMcpServers,
	waitsForApproval,
} from '../../config/load.js'
import { folderConfigFiles } from '../../config/project-files.js'
import type { QuestionFn } from '../../tui/agent.js'
import { scriptText } from '../../tui/terminal-display.js'
import { resolveNamzuHome } from '../state/home.js'
import { projectCarrierPaths } from '../trust/project-carriers.js'
import type { JudgedProjectEntry } from '../trust/project-entries.js'
import { variablesInHeaders } from './plugin-remote.js'
import {
	approveShownMcpServers,
	declineShownMcpServer,
	fingerprintMcpServer,
	isProjectMcpServerDeclined,
	mcpApprovalsPath,
} from './project-approval.js'
import type { McpServerSpec } from './servers.js'
import { readMcpSwitches } from './switch.js'

export const PROJECT_MCP_QUESTION_ID = 'project-mcp-approval'

interface ProjectMcpReviewOptions {
	readonly cwd: string
	readonly profile?: string | undefined
	readonly ask: QuestionFn
	readonly canAsk: () => boolean
	readonly isShadowed?: (name: string) => boolean
	readonly start: (name: string, spec: McpServerSpec) => void
	readonly onError?: (error: unknown) => void
	/** Entries of the folder's settings the person was already asked about in this run. */
	readonly asked?: ReadonlySet<string>
}

/** An entry as it reads now: a changed one is another, and is asked about again. */
export function entryId(entry: { readonly key: string; readonly fingerprint: string }): string {
	return `entry:${entry.key}:${entry.fingerprint}`
}

/** One screen's review queue. Temporarily skipped entries can be asked about in a later session. */
export function projectMcpReview(options: ProjectMcpReviewOptions) {
	const { cwd, profile } = options
	const home = resolveNamzuHome()
	const seen = new Map<string, string>()
	const checked = new Map<string, string>()
	const started = new Set<string>()
	let lastError: string | undefined
	const lifetime = new AbortController()
	let checking = false
	let filesRead: string | undefined
	let waitingEntries: readonly JudgedProjectEntry[] = []

	/**
	 * The folder's settings, skill and agent files and the answers, as a cheap mark of whether to
	 * read them again.
	 */
	const filesNow = (): string =>
		[
			...folderConfigFiles(cwd).map((file) => file.path),
			...projectCarrierPaths(cwd),
			mcpApprovalsPath(home),
		]
			.map((path) => {
				try {
					const found = statSync(path)
					return `${found.mtimeMs}:${found.size}`
				} catch {
					return '-'
				}
			})
			.join('|')

	/**
	 * Ask about one hook or tool server of the folder's own files that is new or changed, the way
	 * `.mcp.json` servers are asked about. True when a question was put.
	 */
	const reviewFolderEntry = async (): Promise<boolean> => {
		const mark = filesNow()
		if (mark !== filesRead) {
			filesRead = mark
			waitingEntries = readFolderEntries({ cwd, ...(profile ? { profile } : {}) }).filter(
				(entry) => entry.state === 'waiting',
			)
		}
		const entry = waitingEntries.find((candidate) => {
			const id = entryId(candidate)
			return !seen.has(id) && !options.asked?.has(id)
		})
		if (!entry) return false
		const from = scriptText(relative(cwd, entry.file) || entry.file)
		const preview = `${scriptText(folderEntryTitle(entry))}\n${scriptText(entry.runs)}`
		const needsTerminal = Buffer.byteLength(preview) > 4_000
		const server = entry.kind === 'server'
		const answer = await options.ask(
			{
				questionId: PROJECT_MCP_QUESTION_ID,
				header: server ? 'Tool server approval' : 'Hook approval',
				question: needsTerminal
					? `Review a ${server ? 'tool server' : 'hook'} from ${from} with namzu hooks approve in your own terminal to see all of it.`
					: server
						? `Start the new or changed tool server ${scriptText(entry.name ?? '', { maxCells: 64 })} from ${from}?`
						: `Run the new or changed hook from ${from}?`,
				// The card arrives by itself: Enter leaves the entry waiting, a number only moves.
				options: [
					{ id: 'later', label: 'Not now', description: 'Leave it waiting. It does not run.' },
					{ id: 'never', label: 'Never', description: 'Turn it off and stop asking.' },
					...(needsTerminal
						? []
						: [
								{
									id: 'approve',
									label: 'Approve',
									description: server
										? 'Save your approval and connect this server.'
										: 'Save your approval. It runs from your next conversation.',
									preview,
								},
							]),
				],
				multiSelect: false,
				allowFreeText: false,
			},
			lifetime.signal,
		)
		if (lifetime.signal.aborted || answer.kind === 'abort') return true
		seen.set(entryId(entry), entry.fingerprint)
		if (answer.kind !== 'answer' || answer.selectedOptionIds.length !== 1) return true
		const [choice] = answer.selectedOptionIds
		// The answer is bound to what was shown, so a file that changed meanwhile waits again.
		if (choice === 'never') answerFolderEntries({ cwd }, 'off', [entry])
		if (choice !== 'approve' || needsTerminal) return true
		answerFolderEntries({ cwd }, 'run', [entry])
		if (!server || !entry.name || customisationLocked('servers')) return true
		const spec = loadConfig({ cwd, profile }).mcpServers?.[entry.name]
		if (spec && fingerprintMcpServer(spec) === entry.fingerprint && !started.has(entry.name)) {
			started.add(entry.name)
			options.start(entry.name, spec)
		}
		return true
	}

	const check = async (): Promise<void> => {
		if (checking || lifetime.signal.aborted || !options.canAsk()) return
		checking = true
		try {
			if (await reviewFolderEntry()) return
			const { declared, pending } = pendingProjectMcpServers({ cwd })
			const waiting = new Set(pending)
			const entries = Object.entries(declared).flatMap(([name, spec]) => {
				const fingerprint = fingerprintMcpServer(spec)
				if (!waiting.has(name)) {
					return started.has(name) || checked.get(name) === fingerprint
						? []
						: [{ name, spec, fingerprint }]
				}
				checked.delete(name)
				return seen.get(name) === fingerprint ||
					isProjectMcpServerDeclined(home, cwd, name, fingerprint)
					? []
					: [{ name, spec, fingerprint }]
			})
			if (entries.length === 0) return
			const { config, toolServers } = loadConfigWithProvenance({ cwd, profile })
			if (customisationLocked('servers')) return
			for (const { name, spec, fingerprint } of entries) {
				if (!options.canAsk() || lifetime.signal.aborted) return
				if (!waiting.has(name)) {
					checked.set(name, fingerprint)
					if (
						!started.has(name) &&
						fingerprintMcpServer(config.mcpServers?.[name]) === fingerprint
					) {
						started.add(name)
						options.start(name, spec)
					}
					continue
				}
				if (!waitsForApproval(toolServers, name) || options.isShadowed?.(name)) continue
				// A server the person switched off is not asked about; its row still offers the approval.
				if (readMcpSwitches(home).isOff({ origin: 'project-file', folder: cwd }, name)) continue
				const command = spec.command
					? [spec.command, ...(Array.isArray(spec.args) ? spec.args : [])]
							.map((arg) => JSON.stringify(arg))
							.join(' ')
					: (spec.url ?? '')
				const sends = [
					...new Set([
						...variablesInHeaders(spec.env),
						...variablesInHeaders(spec.headers),
						...(Array.isArray(spec.inheritEnv) ? spec.inheritEnv : []),
					]),
				]
				const preview = [
					scriptText(command),
					spec.cwd ? `Working directory: ${scriptText(spec.cwd)}` : '',
					sends.length ? `Reads environment variables ${scriptText(sends.join(', '))}.` : '',
				]
					.filter(Boolean)
					.join('\n')
				// Desktop's question card can show up to 4,000 characters of preview.
				// Offer approval there only when the person can inspect the full command.
				const needsTerminal = Buffer.byteLength(preview) > 4_000
				const question = needsTerminal
					? `Review ${scriptText(name, { maxCells: 64 })} from .mcp.json with namzu mcp approve in your own terminal to see the full command.`
					: `Start ${scriptText(name, { maxCells: 64 })} from this project’s .mcp.json?`
				const answer = await options.ask(
					{
						questionId: PROJECT_MCP_QUESTION_ID,
						header: 'Tool server approval',
						question,
						options: [
							{ id: 'later', label: 'Not now', description: 'Leave it waiting for approval.' },
							{
								id: 'never',
								label: 'Never',
								description: 'Keep this configuration from prompting again.',
							},
							...(needsTerminal
								? []
								: [
										{
											id: 'approve',
											label: 'Approve',
											description: 'Save your approval and connect this server.',
											preview,
										},
									]),
						],
						multiSelect: false,
						allowFreeText: false,
					},
					lifetime.signal,
				)
				if (lifetime.signal.aborted || answer.kind === 'abort') return
				seen.set(name, fingerprint)
				if (answer.kind !== 'answer' || answer.selectedOptionIds.length !== 1) continue
				const [choice] = answer.selectedOptionIds
				if ((choice !== 'approve' || needsTerminal) && choice !== 'never') return
				// Re-read before recording the answer so a stale card cannot replace a newer approval.
				const now = pendingProjectMcpServers({ cwd })
				if (!now.pending.includes(name) || fingerprintMcpServer(now.declared[name]) !== fingerprint)
					return
				if (choice === 'approve') approveShownMcpServers(home, cwd, [{ name, fingerprint }])
				if (choice === 'never') declineShownMcpServer(home, cwd, name, fingerprint)
				if (choice === 'approve') {
					const current = pendingProjectMcpServers({ cwd })
					const effective = loadConfig({ cwd, profile }).mcpServers?.[name]
					if (
						!customisationLocked('servers') &&
						!started.has(name) &&
						!current.pending.includes(name) &&
						fingerprintMcpServer(current.declared[name]) === fingerprint &&
						fingerprintMcpServer(effective) === fingerprint
					) {
						started.add(name)
						options.start(name, spec)
					}
				}
				return
			}
		} catch (error) {
			const message = String(error)
			if (lastError !== message) options.onError?.(error)
			lastError = message
		} finally {
			checking = false
		}
	}

	return { check, close: () => lifetime.abort() }
}

export function watchProjectMcpApprovals(options: ProjectMcpReviewOptions): () => void {
	const review = projectMcpReview(options)
	const timer = setInterval(() => void review.check(), 1_000)
	timer.unref()
	return () => {
		clearInterval(timer)
		review.close()
	}
}
