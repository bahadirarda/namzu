/**
 * The pre-execution gate every session of this application runs under.
 *
 * The kernel's read-only allowance asks whether a tool's read-only CLAIM can be
 * believed; it never asks what the call reaches. A page fetch changes nothing
 * here and so claims read-only, and without the exclusion below it would run
 * unasked on every domain. Network tools therefore fall through to the
 * operator's rules, the remembered answers and, last, the question, in every
 * session that uses this gate: the main conversation, a sub-agent, a Pal's
 * session and headless runs.
 *
 * `web_search` keeps the behaviour it has always had: it sends a query to a
 * search service and fetches no page, and it runs without a question. Its
 * allowance is a rule placed after the operator's own, so a `deny` or `ask` a
 * person wrote for it still decides first.
 */

import type { AuthorizationGateConfig, AuthorizationRule } from '@namzu/sdk'
import { sendFloorRule } from './send-floor.js'

/** Tools that reach another host, which the read-only allowance must not approve. */
export const NETWORK_CATEGORY = 'network'

const SEND_FLOOR = sendFloorRule()

const SEARCH_ALLOWANCE: AuthorizationRule = { type: 'allow_by_name', toolNames: ['web_search'] }

/**
 * Loading a skill hands the model written instructions and nothing else: no file is changed, no host
 * is reached. The commands a skill's text holds and every call the model makes after reading it are
 * each gated on their own, so a question at the load protected nothing and read as "Allow Namzu to
 * skill?" in front of a person who asked for a Word file. Placed after the operator's rules, so a
 * `deny` or `ask` written for the tool still decides first.
 */
const SKILL_ALLOWANCE: AuthorizationRule = { type: 'allow_by_name', toolNames: ['skill'] }

/**
 * Starting a project's development server runs a shell line, and that line is asked about as a
 * `bash` call of its own, with its full command. A second question about the tool that hands it over
 * would say nothing the first does not. Stopping reaches only a server started that way. Added to the
 * rules of a session that offers the tool, after the operator's own.
 */
export const DEV_SERVER_ALLOWANCE: AuthorizationRule = {
	type: 'allow_by_name',
	toolNames: ['dev_server'],
}

/**
 * The gate for a session, with the operator's rules in it.
 *
 * The dangerous-pattern denial is the floor and outranks everything; the
 * read-only allowance is consulted after the operator's rules, so
 * `read = "ask"` is reachable.
 */
export function cliGate(rules: readonly AuthorizationRule[] | undefined): AuthorizationGateConfig {
	return {
		enabled: true,
		allowReadOnlyTools: true,
		allowReadOnlyExcludeCategories: [NETWORK_CATEGORY],
		denyDangerousPatterns: true,
		logDecisions: false,
		// First, and deny-only: a command line a session runs may not run `namzu send`, in every permission
		// mode and whatever a rule says. See `send-floor.ts`.
		rules: [SEND_FLOOR, ...(rules ?? []), SEARCH_ALLOWANCE, SKILL_ALLOWANCE],
	}
}
