/**
 * Moving a running terminal session to another folder (`/cd`, or a conversation resumed in its own
 * folder). A new App is started for the folder in the same terminal, with the context a launch there
 * would have built, so tools, project instructions, permissions and settings are that folder's.
 */

import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import type { SessionId } from '@namzu/sdk'

import {
	bindTrustedProjectContext,
	refreshTrustedProjectContext,
	resolveTrustedProjectContext,
} from '../config/trusted-project-context.js'
import type { FolderGrants } from '../integrations/trust/folder-grants.js'
import { hasAcknowledgedBypass } from '../permissions/consent.js'
import { planLaunchMode } from '../permissions/launch.js'
import type { PermissionMode } from '../permissions/mode.js'
import type { TuiContext } from './types.js'

/** A move asked for: where, and which conversation the new session opens. */
export interface FolderMove {
	readonly cwd: string
	/** Open this conversation of that folder. */
	readonly conversationId?: SessionId
	/** Copy the conversation on screen into that folder and open the copy (`/cd`). */
	readonly carry: boolean
	/** A new copy of that conversation is made there, and it is the one opened. */
	readonly copy?: boolean
}

/** A move waiting on the folder's trust question, with what the folder's files would approve. */
export interface FolderTrust extends FolderMove {
	readonly grants: FolderGrants
}

/** How the App asks the launcher to move; absent where the session cannot move. */
/** What a `/resume` asked for beside a running reply carries to the session that opens. */
export interface SessionPick {
	readonly query?: string
	/** The conversation being answered, which the list there leaves out. */
	readonly beside?: string
}

export interface FolderSwitch {
	/** The context a session in `cwd` runs on. Throws when the folder's files do not load. */
	readonly contextFor: (cwd: string, carry?: FolderCarry) => TuiContext
	/** Replaces the running App with one on `next`. The caller has closed its session first. */
	readonly enter: (next: TuiContext) => void
}

/** What the session being left hands to the next one. */
export interface FolderCarry {
	/** The permission mode to start in, where the folder allows it. */
	readonly mode?: PermissionMode
	/** The account the carried conversation runs on. */
	readonly account?: string
}

/**
 * The context for `cwd`, read from its files now, without what belonged to the launch alone: the
 * conversation it opened, the message it typed, and the model, account, name and permission mode
 * that applied to its first session. It resolves and refreshes the same way, so what the App reads
 * again for the folder carries none of them back.
 */
export function folderContext(
	initial: TuiContext,
	cwd: string,
	carry: FolderCarry = {},
): TuiContext {
	const shape = (loaded: TuiContext): TuiContext => {
		const {
			initialConversationId: _conversation,
			openResumePicker: _picker,
			folderNotice: _notice,
			launchSettings,
			...next
		} = loaded
		const {
			provider: _provider,
			account: _account,
			model: _model,
			effort: _effort,
			fast: _fast,
			message: _message,
			piped: _piped,
			pipedLate: _late,
			name: _name,
			permissionMode: _mode,
			...rest
		} = launchSettings ?? {}
		// The folder may close what the mode needs.
		const carried =
			(carry.mode === 'bypass' && next.bypassAvailable === false) ||
			(carry.mode === 'classify' && next.permissionSettings?.disableAutoMode === true)
				? undefined
				: carry.mode
		// Otherwise the folder's own settings choose, as they would for a launch in it.
		const planned = planLaunchMode({
			settings: next.permissionSettings,
			interactive: true,
			allowBypassFlag: next.allowDangerouslySkipPermissions,
		})
		const plan =
			'plan' in planned && !(planned.plan.mode === 'bypass' && !hasAcknowledgedBypass())
				? planned.plan
				: undefined
		const mode = carried ?? (plan?.source === 'config-default' ? plan.mode : undefined)
		const kept = {
			...rest,
			...(mode ? { permissionMode: mode } : {}),
			...(carry.account ? { account: carry.account } : {}),
		}
		return {
			...next,
			skipPermissions: false,
			permissionSource: carried ? 'launch-flag' : (plan?.source ?? 'default'),
			...(Object.keys(kept).length > 0 ? { launchSettings: kept } : {}),
		}
	}
	return bindTrustedProjectContext(
		shape({ ...refreshTrustedProjectContext(initial, cwd), cwd }),
		(at) => shape(resolveTrustedProjectContext(initial, at)),
		(at) => shape(refreshTrustedProjectContext(initial, at)),
	)
}

export type FolderArgument = { readonly cwd: string } | { readonly error: string }

/**
 * What was typed after `/cd`: nothing is the home folder, `~` expands, a relative path is read from
 * the folder the session is in, and one pair of surrounding quotes is not part of the path.
 */
export function folderArgument(typed: string, from: string, home = homedir()): FolderArgument {
	const trimmed = typed.trim()
	const unquoted = /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed
	const expanded =
		unquoted === '' || unquoted === '~'
			? home
			: unquoted.startsWith('~/')
				? join(home, unquoted.slice(2))
				: unquoted
	const target = resolve(from, expanded)
	try {
		if (!statSync(target).isDirectory()) return { error: `Not a folder: ${target}` }
		return { cwd: realpathSync(target) }
	} catch (error) {
		return {
			error:
				(error as NodeJS.ErrnoException).code === 'ENOENT'
					? `No folder at ${target}.`
					: `Cannot open ${target}: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}
