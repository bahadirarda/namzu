/**
 * A call the server refused for lack of a sign-in: the person is asked, signs in, and the call is
 * made once more.
 */

import {
	MCPHttpStatusError,
	type ToolContext,
	type ToolDefinition,
	type ToolResult,
	type Toolset,
} from '@namzu/sdk'

import { cliLogger } from '../../logging.js'
import type { QuestionFn } from '../../tui/agent.js'
import { openInBrowser } from '../../tui/open-browser.js'

export interface McpSignInNeed {
	readonly server: string
	readonly url: string
	readonly headers?: Readonly<Record<string, string>>
}

/**
 * Asks the person and runs the sign-in. True when they are signed in now; `no-browser` when they
 * agreed and no page could be opened here.
 */
export type McpCallSignIn = (
	need: McpSignInNeed,
	signal: AbortSignal,
) => Promise<boolean | 'no-browser'>

/** What to do where no browser can be opened. */
export function signInByCommand(server: string): string {
	return `No browser could be opened here. Sign in with: namzu mcp login ${server}`
}

/** How long a person has to finish signing in while the call waits. */
const SIGN_IN_WAIT_MS = 5 * 60_000

/** What a call may still take beside that wait. */
const CALL_AFTER_SIGN_IN_MS = 2 * 60_000

/** The server's toolsets, each of whose calls can ask for a sign-in; one question at a time. */
export function signingInOnRefusal(
	entries: readonly Toolset[],
	need: McpSignInNeed,
	signIn: McpCallSignIn,
): readonly Toolset[] {
	let asking: Promise<boolean | 'no-browser'> | undefined
	const once = (signal: AbortSignal): Promise<boolean | 'no-browser'> => {
		asking ??= signIn(need, signal)
			.catch(() => false)
			.finally(() => {
				asking = undefined
			})
		return asking
	}
	// The same definition stays the same object, for the wrappers that keep theirs by it.
	const wrapped = new WeakMap<ToolDefinition, ToolDefinition>()
	const wrap = (tool: ToolDefinition): ToolDefinition => {
		let found = wrapped.get(tool)
		if (!found) {
			found = {
				...tool,
				// A tool with no window of its own, as reading a resource or a prompt has none, gets the
				// executor's two minutes, which would end it while the person is still signing in.
				timeoutMs: tool.timeoutMs ?? SIGN_IN_WAIT_MS + CALL_AFTER_SIGN_IN_MS,
				execute: async (input: unknown, context: ToolContext) => {
					let refusal: unknown
					let answered: ToolResult | undefined
					try {
						answered = await tool.execute(input, context)
						// A resource or prompt answers its own failure and marks this one.
						if ((answered.data as { code?: unknown } | undefined)?.code !== 'mcp_sign_in_required')
							return answered
					} catch (error) {
						if (!(error instanceof MCPHttpStatusError && error.status === 401)) throw error
						refusal = error
					}
					const asIs = () => {
						if (answered) return answered
						throw refusal
					}
					if (context.abortSignal.aborted) return asIs()
					const signed = await once(context.abortSignal)
					if (signed === 'no-browser') {
						const why = answered?.error ?? (refusal as Error).message
						throw new Error(`${why}. ${signInByCommand(need.server)}`, { cause: refusal })
					}
					if (!signed || context.abortSignal.aborted) return asIs()
					return await tool.execute(input, context)
				},
			}
			wrapped.set(tool, found)
		}
		return found
	}
	return entries.map((entry) => ({
		...entry,
		tools: () => entry.tools().map(wrap),
	}))
}

/**
 * The sign-in asked for in the middle of the work: one question, then the same sign-in
 * `mcp login` makes, in the person's browser.
 */
export function signInThroughQuestions(
	ask: () => QuestionFn | undefined,
	open: (url: string) => unknown = openInBrowser,
): McpCallSignIn {
	let counter = 0
	return async (need, signal) => {
		const answerer = ask()
		if (!answerer) return false
		counter += 1
		const answer = await answerer(
			{
				questionId: `connector-sign-in-${counter}`,
				question: `Reconnect ${need.server} to continue.`,
				options: [
					{ id: 'yes', label: 'Reconnect' },
					{ id: 'no', label: 'Not now' },
				],
				multiSelect: false,
				allowFreeText: false,
			},
			signal,
		)
		if (answer.kind !== 'answer' || answer.selectedOptionIds[0] !== 'yes') return false
		// Without a page to use, waiting for the browser to come back is waiting for nothing.
		const unopened = new AbortController()
		try {
			// Loaded when first needed: it brings the sign-in library and a listener with it.
			const { loginMcpServer } = await import('../../commands/mcp-oauth-login.js')
			await loginMcpServer({
				name: need.server,
				endpoint: need.url,
				...(need.headers ? { headers: need.headers } : {}),
				signal: AbortSignal.any([signal, unopened.signal]),
				noBrowser: false,
				challenged: true,
				timeoutMs: SIGN_IN_WAIT_MS,
				openAuthorization: (url) => {
					if (open(url) === false) unopened.abort()
				},
				print: () => {},
			})
			return true
		} catch (error) {
			if (unopened.signal.aborted) return 'no-browser'
			cliLogger().warn('MCP sign-in during a call did not finish', {
				'namzu.connector.server': need.server,
				'exception.message': error instanceof Error ? error.message : String(error),
			})
			return false
		}
	}
}
