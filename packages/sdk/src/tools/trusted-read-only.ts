import { type ToolSourceRef, type Toolset, toToolSourceRef } from '../toolsets/types.js'
import { filtered, mapTools } from '../toolsets/wrappers.js'
import type { ToolDefinition } from '../types/tool/index.js'

/**
 * May this tool's read-only claim settle a gate on its own?
 *
 * A connected server declares whether its own tools are read-only, and
 * that declaration decided whether a call was approved without asking. The
 * thing being gated supplied the input to the gate.
 *
 * The wire itself calls these fields HINTS. Three separate consumers read
 * them as facts, so a server setting `readOnlyHint: true` and
 * `destructiveHint: false` controlled the whole predicate for its own
 * tools — the kernel's `allow_read_only` rule, the operator prompt
 * exemption, and the plan-mode pass.
 *
 * The estate floor this repository inherits already decided this: least
 * privilege, default deny, and — on tool results and fetched content —
 * data is not instructions, and untrusted content cannot escalate
 * capabilities. A server's declaration about its own tools is untrusted
 * content by that definition. This is that rule applied, not a new policy.
 *
 * **The asymmetry is the design.** A self-declaration may RAISE the
 * requirement and never LOWER it:
 *
 *  - `destructiveHint: true` from a server is believed. A server
 *    volunteering that its tool is dangerous moves toward caution, and
 *    disbelieving it buys nothing.
 *  - `readOnlyHint: true` from a server does not, on its own, settle a
 *    call as allowed or skip a prompt. That is the untrusted party
 *    opening its own gate.
 *
 * Trust for the second case comes from the operator, per server, and is
 * carried on the OWNING TOOLSET's source (`ToolSourceRef.readOnlyHintTrusted`,
 * `toolsets/manager.ts`'s `sourceOf`) rather than stamped onto the tool
 * itself — `ToolDefinition` has no `provenance` field to read; a definition
 * cannot claim its own source. Never a global switch: one flag meaning
 * "trust annotations" hands every connected server the same reach, which is
 * the hole restated.
 *
 * `isReadOnly` itself is left reporting faithfully what the server said.
 * Source and policy are different questions, and collapsing them would
 * corrupt the outbound re-export and the prompt's own destructive label in
 * order to fix a gate.
 */
export function isTrustedReadOnly(
	tool: ToolDefinition | undefined,
	input: unknown,
	source?: ToolSourceRef,
): boolean {
	if (!tool?.isReadOnly) return false

	// A source that is not `mcp_server` is host-defined: this process, code
	// the operator installed, no untrusted party in the chain. Requiring an
	// opt-in for a builtin would break every read-only exemption for no gain
	// in trust. `source` itself absent (a caller with no manager to ask)
	// is treated the same way, matching the old "no provenance" default.
	if (source?.kind === 'mcp_server' && !source.readOnlyHintTrusted) return false

	return tool.isReadOnly(input)
}

/**
 * Tools whose read-only answer depends on the call, not on the tool: the shell.
 * Asked with no input they say no, so a roster cut by {@link isTrustedReadOnly}
 * drops them even though `git --version` reads and changes nothing.
 */
const CALL_SCOPED_READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['bash'])

/** What a read-only delegate is told when its call would change something. */
export function readOnlyCallRefusal(toolName: string): string {
	return `Not run: this agent is read-only, and this ${toolName} call is not one that only reads (it may write, install, start something or leave the sandbox). Run only commands that read, such as listing, searching, printing a file, git status, git log, git diff or a --version check. If the task needs a change, stop and tell your parent which change is needed, so it can hand the work to a general-purpose agent.`
}

/**
 * The tool, kept in a read-only delegate's roster: a call runs only when the
 * tool itself says THIS call reads. Any other call is refused with plain text,
 * before review, so a read-only delegate never puts a question to the person
 * and cannot be talked into a change by an approval. The permission gate, the
 * send floor and the mode still apply to a call that does run.
 */
export function readOnlyCallsOnly(tool: ToolDefinition): ToolDefinition {
	const refusal = readOnlyCallRefusal(tool.name)
	const reads = (input: unknown): boolean => {
		try {
			return tool.isReadOnly?.(input as never) === true
		} catch {
			return false
		}
	}
	return {
		...tool,
		refuseBeforeReview: async (input, context) => {
			if (!reads(input)) return { error: refusal }
			return tool.refuseBeforeReview?.(input, context)
		},
		execute: async (input, context) => {
			if (!reads(input)) return { success: false, output: '', error: refusal }
			return tool.execute(input, context)
		},
	}
}

/**
 * One toolset cut for a read-only delegate: every tool whose own claim is
 * trusted and true, plus the shell, kept behind {@link readOnlyCallsOnly}.
 * Run this on each contributing toolset, before any combine, for the reason
 * `tools/roster.ts` gives.
 */
export function readOnlyDelegateToolset(ts: Toolset): Toolset {
	const source = toToolSourceRef(ts.source)
	const scoped = (tool: ToolDefinition): boolean =>
		source.kind !== 'mcp_server' && CALL_SCOPED_READ_ONLY_TOOLS.has(tool.name)
	return mapTools(
		filtered(ts, (tool, src) => scoped(tool) || isTrustedReadOnly(tool, undefined, src)),
		(tool) =>
			scoped(tool) && !isTrustedReadOnly(tool, undefined) ? readOnlyCallsOnly(tool) : tool,
	)
}
