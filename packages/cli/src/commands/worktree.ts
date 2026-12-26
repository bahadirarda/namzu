/** Operator commands for durable, Namzu-owned Git worktrees. */

import { EXIT_OK, EXIT_USAGE } from '../exit-codes.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import { openWorktreeHookRuntime } from '../integrations/worktrees/hook-host.js'
import { deleteListedWorktree, listWorktrees } from '../integrations/worktrees/inventory.js'
import {
	type WorktreeLosses,
	type WorktreeResume,
	openManagedWorktrees,
	uncommittedSentence,
	worktreeOpenHint,
} from '../integrations/worktrees/managed.js'
import { projectFilesDeclaringWorktreeCreate } from '../integrations/worktrees/untrusted-hook.js'
import { decideHeadlessTrust } from '../permissions/headless-trust.js'
import { terminalDisplayText } from '../tui/terminal-display.js'
import { WORKTREE_ACTIONS } from './actions/small.js'
import { parseConversationId } from './conversation-id.js'
import type { CommandDef } from './types.js'

const HELP = `namzu worktree — separate checkouts with separate conversation histories

Usage:
  namzu worktree list
  namzu worktree create [name]
  namzu worktree fork <conversation-id> [name]
  namzu worktree resume <name> [conversation-id]
  namzu worktree remove <name> [--force]

Names use lowercase letters, digits and hyphens. Creation starts from this
checkout's committed HEAD, with a copy of its uncommitted files; they stay here
too. Untracked files named in .worktreeinclude (gitignore syntax) and the
untracked connector and instruction files at the top of the main checkout are
copied. A worktrees.setupCommand runs in each new worktree. "fork" copies the
settled conversation to the new checkout's project; "resume" opens its latest
conversation unless an id is given. Worktrees are never deleted automatically:
"remove" deletes one, refusing while it has uncommitted or ignored files, which
--force deletes with it. Its branch and conversations stay.\n`

function removeOperands(operands: readonly string[]): { name: string; force: boolean } | undefined {
	const rest = operands.filter((operand) => operand !== '--force')
	const name = rest[0]
	return rest.length === 1 && operands.length <= 2 && name !== undefined && !name.startsWith('-')
		? { name, force: rest.length < operands.length }
		: undefined
}

/** What removing a worktree loses, one line each, the first names of a long list. */
function lostLines(losses: WorktreeLosses): string[] {
	const named = (title: string, files: readonly string[]): string[] =>
		files.length === 0
			? []
			: [
					`${title} (${files.length}):`,
					// All of them: what is deleted is what was said.
					...files.map((file) => `  ${file}`),
				]
	return [
		...named('Uncommitted files', losses.changed),
		...named('Files git ignores', losses.ignored),
		...named('Other Git repositories', losses.repositories),
		...(losses.unfinished ? ['An unfinished merge, rebase, cherry-pick, revert or bisect.'] : []),
		...named('Commits that no branch holds', losses.commits),
	]
}

/** The launcher is supplied by cli.ts so a resume uses its normal TUI setup. */
export function createWorktreeCommand(
	launch?: (target: WorktreeResume) => Promise<number>,
): CommandDef {
	return {
		name: 'worktree',
		description: 'Create, fork, list, resume and remove managed Git worktrees',
		passThrough: true,
		help: HELP,
		actions: WORKTREE_ACTIONS,
		handler: async ({ ctx, rawArgs }) => {
			const [verb = 'list', ...operands] = rawArgs
			if (
				!(
					(verb === 'list' && operands.length === 0) ||
					(verb === 'create' && operands.length <= 1) ||
					(verb === 'fork' && operands.length >= 1 && operands.length <= 2) ||
					(verb === 'resume' && operands.length >= 1 && operands.length <= 2) ||
					(verb === 'remove' && removeOperands(operands) !== undefined)
				)
			) {
				ctx.formatter.error({ message: HELP })
				return EXIT_USAGE
			}
			let hookRuntime: Awaited<ReturnType<typeof openWorktreeHookRuntime>> | undefined
			try {
				if (verb === 'remove') {
					const { name, force } = removeOperands(operands) as {
						name: string
						force: boolean
					}
					const found = (await listWorktrees(process.cwd())).find((item) => item.name === name)
					if (!found) throw new Error(`There is no managed worktree named ${name} here.`)
					const lost = lostLines(found.losses)
					const deletable =
						found.holders.length === 0 && !found.current && found.losses.repositories.length === 0
					if (lost.length > 0 && !force && deletable) {
						ctx.formatter.error({
							message: terminalDisplayText(
								`${name} was kept. Removing it would lose:\n${lost.join('\n')}\nRun \`namzu worktree remove ${name} --force\` to delete it anyway.`,
							),
						})
						return EXIT_USAGE
					}
					if (lost.length > 0 && deletable)
						ctx.formatter.info(
							terminalDisplayText(
								`${name} holds what would be deleted with it:\n${lost.join('\n')}`,
							),
						)
					await deleteListedWorktree(process.cwd(), found)
					ctx.formatter.print({
						removed: found.path,
						text: terminalDisplayText(
							`Removed the worktree at ${found.path}.${found.branch ? ` The branch ${found.branch} stays.` : ''}`,
						),
					})
					return EXIT_OK
				}
				const sourceId = verb === 'fork' ? parseConversationId(operands[0] as string) : undefined
				// Only a command that makes a worktree reaches a hook; listing and
				// resuming never start the hook runtime.
				if (verb === 'create' || verb === 'fork') {
					// A folder's own hooks run only once a person trusted it, as for every
					// command; before that only the user's and the managed file's do. This
					// command's context carries no configuration, so the hooks are read here.
					const trust = decideHeadlessTrust({ cwd: process.cwd(), trustFlag: false })
					if (!trust.allowed) {
						const declaring = projectFilesDeclaringWorktreeCreate(process.cwd())
						if (declaring.length > 0) {
							ctx.formatter.error({
								message: terminalDisplayText(
									`${declaring.join(' and ')} declares a worktree_create hook, and this folder is not trusted, so the hook would not run and Namzu would make a Git worktree instead of it. Nothing was created.\nRun \`namzu\` here once and accept the trust prompt, then run this command again.`,
								),
							})
							return EXIT_USAGE
						}
					}
					const { loadBootstrapConfigWithProvenance, loadConfigWithProvenance } = await import(
						'../config/load.js'
					)
					const config = trust.allowed
						? loadConfigWithProvenance({ cwd: trust.cwd }).config
						: loadBootstrapConfigWithProvenance({}).config
					hookRuntime = await openWorktreeHookRuntime(config, process.cwd(), (line) =>
						ctx.formatter.info(terminalDisplayText(line)),
					)
				}
				const manager = await openManagedWorktrees(process.cwd(), {
					...(hookRuntime?.hooks
						? { hooks: hookRuntime.hooks.host, onNotice: hookRuntime.hooks.onNotice }
						: { onNotice: (line: string) => ctx.formatter.info(terminalDisplayText(line)) }),
				})
				if (verb === 'list') {
					const worktrees = await manager.list()
					const text =
						worktrees.length === 0
							? 'No managed worktrees in this repository.'
							: worktrees
									.map(
										(item) =>
											`${item.label}  ${item.path}${item.dirty ? '  (uncommitted files)' : ''}`,
									)
									.join('\n')
					ctx.formatter.print({
						worktrees,
						text: terminalDisplayText(text),
					})
					return EXIT_OK
				}
				if (verb === 'create') {
					const created = await manager.create(operands[0])
					ctx.formatter.print({
						...created,
						text: terminalDisplayText(
							created.madeByHook
								? `Created a worktree at ${created.path} with a worktree_create hook.\nOpen it: ${worktreeOpenHint(created.path)}\nNamzu does not manage it: it is not in \`namzu worktree list\`, and removing it is a worktree_remove hook's job or yours.`
								: [
										`Created ${created.branch} at ${created.path}.`,
										`Open it: ${worktreeOpenHint(created.path)}`,
										uncommittedSentence(created),
									]
										.filter(Boolean)
										.join('\n'),
						),
					})
					return EXIT_OK
				}
				if (sourceId !== undefined) {
					const forked = await manager.fork(sourceId, operands[1])
					ctx.formatter.print({
						...forked,
						text: terminalDisplayText(
							[
								`Forked ${forked.copied} messages into ${displayConversationTitle(forked.title)} at ${forked.path}.`,
								`Open it: ${worktreeOpenHint(forked.path, forked.conversationId)}`,
								uncommittedSentence(forked),
							]
								.filter(Boolean)
								.join('\n'),
						),
					})
					return EXIT_OK
				}
				const target = await manager.resume(operands[0] as string, operands[1])
				if (launch && process.stdout.isTTY) {
					return await launch(target)
				}
				ctx.formatter.print({
					...target,
					text: terminalDisplayText(
						`Open ${target.worktree.label}: ${worktreeOpenHint(target.worktree.path, target.conversationId)}`,
					),
				})
				return EXIT_OK
			} catch (cause) {
				ctx.formatter.error({
					message: terminalDisplayText(cause instanceof Error ? cause.message : String(cause)),
				})
				return EXIT_USAGE
			} finally {
				await hookRuntime?.close().catch(() => undefined)
			}
		},
	}
}
