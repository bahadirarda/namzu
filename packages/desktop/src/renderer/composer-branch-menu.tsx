import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { type FormEvent, useRef, useState } from 'react'
import type {
	BranchSwitchOutcomeView,
	BranchSwitchRequestView,
	ProjectBranchesView,
} from '../shared/branch-protocol.js'
import { plainErrorText } from '../shared/plain-error.js'
import { CheckIcon, GitBranchIcon, PlusIcon, SearchIcon } from './icons.js'
import { commitsOnKey } from './picker-commit.js'
import { foldedIncludes } from './text-fold.js'
import { Button } from './ui/button.js'
import { Input } from './ui/input.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'

export interface BranchControl {
	list: () => Promise<ProjectBranchesView | null>
	switchTo: (request: BranchSwitchRequestView) => Promise<BranchSwitchOutcomeView>
	/** Open the changes, where uncommitted work can be looked at and committed. */
	onReview?: () => void
	/**
	 * With a worktree asked for, a branch is only where the copy starts: picking one switches
	 * nothing in the folder.
	 */
	pick?: {
		/** The branch picked; absent for the one a worktree starts from by itself. */
		branch: string | undefined
		/** That one, where it is not the branch checked out. */
		startsFrom?: string
		/** The worktree is being made from the branch named; it cannot be changed any more. */
		locked?: boolean
		onPick: (branch: string | undefined) => void
	}
}

type Listed =
	| { state: 'loading' }
	| { state: 'ready'; value: ProjectBranchesView }
	| { state: 'failed'; reason: string }

type Step = { kind: 'list' } | { kind: 'confirm'; branch: string } | { kind: 'create' }

const files = (count: number) => `${count} uncommitted ${count === 1 ? 'file' : 'files'}`

const REPLY_RUNNING = 'A reply is running here. Wait for it to finish, or stop it.'

/**
 * The branch under the message box, as a menu: switch to another local branch, or create one from
 * here and switch to it. The list is read each time it opens. Uncommitted files are named before a
 * switch, and git's refusal is shown in its own words. Nothing is forced, stashed or committed.
 */
export function ComposerBranchMenu({
	label,
	control,
	running,
}: {
	/** The checked-out branch, or what to say where there is none. */
	label: string
	control: BranchControl
	running: boolean
}) {
	const [open, setOpen] = useState(false)
	const [listed, setListed] = useState<Listed>({ state: 'loading' })
	const [step, setStep] = useState<Step>({ kind: 'list' })
	const [query, setQuery] = useState('')
	const [name, setName] = useState('')
	const [busy, setBusy] = useState(false)
	const [refusal, setRefusal] = useState<string>()
	const [note, setNote] = useState<string>()
	// An answer for a menu that was closed and opened again is dropped.
	const asked = useRef(0)

	const load = () => {
		const id = ++asked.current
		setListed({ state: 'loading' })
		control.list().then(
			(value) => {
				if (id !== asked.current) return
				setListed(
					value
						? { state: 'ready', value }
						: { state: 'failed', reason: 'This folder is not a Git repository.' },
				)
			},
			(error) => {
				if (id === asked.current)
					setListed({ state: 'failed', reason: plainErrorText(error, 'list the branches') })
			},
		)
	}
	const change = (next: boolean) => {
		// A switch under way is waited for, so its answer has somewhere to be said.
		if (!next && busy) return
		setOpen(next)
		if (!next) return
		setStep({ kind: 'list' })
		setQuery('')
		setRefusal(undefined)
		setNote(undefined)
		load()
	}

	const view = listed.state === 'ready' ? listed.value : undefined
	const pick = control.pick
	const stopped = pick ? undefined : (view?.blocked ?? (running ? REPLY_RUNNING : undefined))
	// Where the copy starts when none is picked, and what the chip names meanwhile.
	const byItself = pick?.startsFrom ?? view?.current ?? undefined
	const shown = pick ? (pick.branch ?? pick.startsFrom ?? label) : label
	const checked = pick ? (pick.branch ?? byItself) : (view?.current ?? undefined)

	const run = async (branch: string, create: boolean) => {
		if (!view || busy) return
		setBusy(true)
		setRefusal(undefined)
		try {
			const outcome = await control.switchTo({
				branch,
				create,
				from: {
					branch: view.current,
					commit: view.commit,
					...(view.changes ? { changes: view.changes } : {}),
				},
			})
			if (!outcome.ok) {
				setRefusal(outcome.reason)
				return
			}
			if (outcome.note) {
				setNote(outcome.note)
				setStep({ kind: 'list' })
				load()
			} else setOpen(false)
		} catch (error) {
			setRefusal(plainErrorText(error, 'switch branches'))
		} finally {
			setBusy(false)
		}
	}
	const choose = (branch: string) => {
		if (!view || stopped || busy) return
		if (pick) {
			pick.onPick(branch === byItself ? undefined : branch)
			return setOpen(false)
		}
		if (branch === view.current) return setOpen(false)
		setRefusal(undefined)
		if (view.uncommitted > 0 || view.unreferenced) setStep({ kind: 'confirm', branch })
		else void run(branch, false)
	}

	const search = query.trim()
	// The default branch of the remote is not a local one; it heads the list to be picked again.
	const rows =
		view && pick?.startsFrom && !view.branches.some((branch) => branch.name === pick.startsFrom)
			? [{ name: pick.startsFrom }, ...view.branches]
			: view?.branches
	const visible = rows?.filter((branch) => !search || foldedIncludes(branch.name, search))
	const wanted = name.trim()
	const taken =
		view !== undefined &&
		[...view.branches.map((branch) => branch.name), view.current ?? ''].some(
			(existing) => wanted !== '' && existing.toLowerCase() === wanted.toLowerCase(),
		)
	const create = (event: FormEvent) => {
		event.preventDefault()
		if (wanted && !taken && !stopped) void run(wanted, true)
	}

	const refused = refusal && (
		<div className="composer-branch-refusal" role="alert">
			<p>{refusal}</p>
			<div>
				{control.onReview && view !== undefined && view.uncommitted > 0 && (
					<Button
						variant="outline"
						size="xs"
						onClick={() => {
							setOpen(false)
							control.onReview?.()
						}}
					>
						Review changes
					</Button>
				)}
				<Button
					variant="ghost"
					size="xs"
					onClick={() => {
						setRefusal(undefined)
						setStep({ kind: 'list' })
						load()
					}}
				>
					Look again
				</Button>
			</div>
		</div>
	)

	return (
		<Popover open={open} onOpenChange={change}>
			<PopoverTrigger
				render={
					<Button
						variant="ghost-muted"
						size="xs"
						className="composer-footer-chip composer-branch-name"
						disabled={pick?.locked}
						aria-label={
							pick ? `Start from ${shown}. Choose a branch` : `Branch ${label}. Switch branch`
						}
						title={shown}
					/>
				}
			>
				<GitBranchIcon aria-hidden="true" />
				<span className="composer-branch-text">{shown}</span>
			</PopoverTrigger>
			<PopoverPopup
				side="top"
				align="start"
				padding="none"
				aria-label={pick ? 'Start from' : 'Branches'}
				className="composer-project-popup composer-branch-popup"
			>
				{step.kind === 'list' && (
					<>
						{pick && <p className="composer-branch-said">Start from</p>}
						<div className="composer-project-search">
							<SearchIcon aria-hidden="true" />
							<Input
								nativeInput
								unstyled
								type="search"
								aria-label="Search branches"
								placeholder="Search branches"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</div>
						{stopped && <p className="composer-branch-said">{stopped}</p>}
						{note && (
							<output className="composer-branch-said composer-branch-git">Switched. {note}</output>
						)}
						{refused}
						{listed.state === 'loading' && (
							<output className="composer-project-empty">Reading branches…</output>
						)}
						{listed.state === 'failed' && (
							<div className="composer-branch-refusal" role="alert">
								<p>{listed.reason}</p>
								<div>
									<Button variant="outline" size="xs" onClick={load}>
										Try again
									</Button>
								</div>
							</div>
						)}
						{view && visible && (
							<RadioGroup
								value={checked ?? ''}
								// Arrow keys only move focus; a choice is committed by click, Enter or Space.
								onValueChange={() => {}}
								aria-label="Local branches"
								className="composer-project-list"
							>
								{visible.map((branch) => (
									<Radio.Root
										key={branch.name}
										value={branch.name}
										nativeButton
										render={<button type="button" />}
										className="composer-project-row"
										aria-label={branch.name}
										disabled={busy || Boolean(stopped) || (!pick && branch.elsewhere !== undefined)}
										onClick={(event) => {
											event.preventDefault()
											choose(branch.name)
										}}
										onKeyDown={(event) => {
											if (commitsOnKey(event.key)) {
												event.preventDefault()
												choose(branch.name)
											}
										}}
									>
										<GitBranchIcon aria-hidden="true" />
										<span className="composer-project-name">
											<span title={branch.name}>{branch.name}</span>
											{pick ? null : branch.elsewhere !== undefined ? (
												<small title={branch.elsewhere}>Open in {branch.elsewhere}</small>
											) : (
												branch.name === view.current &&
												view.uncommitted > 0 && <small>{files(view.uncommitted)}</small>
											)}
										</span>
										<span className="composer-project-selection" aria-hidden="true">
											<Radio.Indicator className="composer-project-check">
												<CheckIcon />
											</Radio.Indicator>
										</span>
									</Radio.Root>
								))}
							</RadioGroup>
						)}
						{view && visible?.length === 0 && (
							<p className="composer-project-empty">
								{search
									? 'No matching branches.'
									: view.commit === null
										? 'This repository has no commit yet.'
										: 'No local branches.'}
							</p>
						)}
						{view?.truncated && (
							<p className="composer-branch-said">
								Only the {view.branches.length} most recently changed branches are listed.
							</p>
						)}
						{view && !pick && (
							<div className="composer-project-actions">
								<Button
									variant="ghost"
									size="sm"
									disabled={busy || Boolean(stopped)}
									onClick={() => {
										setName(search)
										setRefusal(undefined)
										setStep({ kind: 'create' })
									}}
								>
									<PlusIcon aria-hidden="true" /> New branch…
								</Button>
							</div>
						)}
					</>
				)}
				{step.kind === 'confirm' && view && (
					<div className="composer-branch-step">
						<p className="composer-branch-title">Switch to {step.branch}?</p>
						{view.uncommitted > 0 && (
							<p>
								{files(view.uncommitted)} in this repository{' '}
								{view.uncommitted === 1 ? 'comes' : 'come'} along to the other branch. Git refuses
								the switch if one would be overwritten.
							</p>
						)}
						{view.unreferenced !== undefined && (
							<p>
								{view.unreferenced} {view.unreferenced === 1 ? 'commit' : 'commits'} made here{' '}
								{view.unreferenced === 1 ? 'is' : 'are'} on no branch and will be hard to find after
								switching. Create a branch first to keep {view.unreferenced === 1 ? 'it' : 'them'}.
							</p>
						)}
						{stopped && <p>{stopped}</p>}
						{refused}
						<div className="composer-branch-buttons">
							<Button
								variant="ghost"
								size="sm"
								disabled={busy}
								onClick={() => {
									setRefusal(undefined)
									setStep({ kind: 'list' })
								}}
							>
								Back
							</Button>
							<Button
								size="sm"
								autoFocus
								disabled={busy || Boolean(stopped)}
								onClick={() => void run(step.branch, false)}
							>
								{busy ? 'Switching…' : 'Switch'}
							</Button>
						</div>
					</div>
				)}
				{step.kind === 'create' && view && (
					<form className="composer-branch-step" onSubmit={create}>
						<p className="composer-branch-title">New branch</p>
						<Input
							nativeInput
							autoFocus
							aria-label="Branch name"
							placeholder="Branch name"
							aria-invalid={taken || undefined}
							value={name}
							spellCheck={false}
							autoComplete="off"
							onChange={(event) => {
								setName(event.target.value)
								setRefusal(undefined)
							}}
						/>
						{taken && <p role="alert">A branch with this name already exists.</p>}
						{view.commit !== null && (
							<p>
								Starts from {view.current ?? 'the commit checked out now'}.
								{view.uncommitted > 0 &&
									` ${files(view.uncommitted)} ${view.uncommitted === 1 ? 'comes' : 'come'} along.`}
							</p>
						)}
						{stopped && <p>{stopped}</p>}
						{refused}
						<div className="composer-branch-buttons">
							<Button
								variant="ghost"
								size="sm"
								disabled={busy}
								onClick={() => {
									setRefusal(undefined)
									setStep({ kind: 'list' })
								}}
							>
								Back
							</Button>
							<Button
								type="submit"
								size="sm"
								disabled={busy || Boolean(stopped) || !wanted || taken}
							>
								{busy ? 'Creating…' : 'Create and switch'}
							</Button>
						</div>
					</form>
				)}
			</PopoverPopup>
		</Popover>
	)
}
