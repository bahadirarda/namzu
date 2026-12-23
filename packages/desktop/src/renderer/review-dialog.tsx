import { Dialog } from '@base-ui/react/dialog'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { useEffect, useRef, useState } from 'react'
import type { ProjectCompareReply, ProjectCompareRequest } from '../shared/protocol.js'
import type { ReviewTargetView } from '../shared/review-protocol.js'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'
import { Select, SelectItem, SelectPopup, SelectTrigger } from './ui/select.js'

export type ReviewKind = ReviewTargetView['kind']

type Listed<T> = { state: 'loading' } | { state: 'ready'; items: T[] } | { state: 'failed' }

const KINDS: readonly { kind: ReviewKind; label: string; hint: string }[] = [
	{
		kind: 'uncommitted',
		label: 'Uncommitted changes',
		hint: 'Staged, unstaged and new files.',
	},
	{
		kind: 'branch',
		label: 'Against a branch',
		hint: 'Everything since this work left that branch.',
	},
	{ kind: 'commit', label: 'One commit', hint: 'What that commit changed.' },
]

function Pick({
	label,
	listed,
	value,
	onChange,
	disabled,
}: {
	label: string
	listed: Listed<{ value: string; label: string }>
	value: string
	onChange: (value: string) => void
	disabled: boolean
}) {
	if (listed.state === 'loading') return <p className="dialog-body">Reading the list…</p>
	if (listed.state === 'failed')
		return (
			<p className="dialog-body" role="alert">
				The list could not be read.
			</p>
		)
	if (!listed.items.length) return <p className="dialog-body">There is none to choose.</p>
	return (
		<Select value={value} onValueChange={(next) => onChange(String(next))} disabled={disabled}>
			<SelectTrigger className="w-full" aria-label={label}>
				<span className="truncate">
					{listed.items.find((item) => item.value === value)?.label ?? label}
				</span>
			</SelectTrigger>
			<SelectPopup>
				{listed.items.map((item) => (
					<SelectItem key={item.value} value={item.value}>
						{item.label}
					</SelectItem>
				))}
			</SelectPopup>
		</Select>
	)
}

/** Chooses what a review looks at, as the terminal's `/review` menu does, and starts it. */
export function ReviewDialog({
	initial,
	compare,
	onStart,
	onClose,
	returnFocus,
}: {
	initial?: ReviewTargetView
	compare?: (request: ProjectCompareRequest) => Promise<ProjectCompareReply | null>
	/** Sends the review. A reason it returns is shown, and the choice stays open. */
	onStart: (target: ReviewTargetView) => Promise<string | undefined>
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [kind, setKind] = useState<ReviewKind>(initial?.kind ?? 'uncommitted')
	const [branch, setBranch] = useState(initial?.kind === 'branch' ? initial.branch : '')
	const [sha, setSha] = useState(initial?.kind === 'commit' ? initial.sha : '')
	const [branches, setBranches] = useState<Listed<{ value: string; label: string }>>({
		state: 'loading',
	})
	const [commits, setCommits] = useState<Listed<{ value: string; label: string }>>({
		state: 'loading',
	})
	const [busy, setBusy] = useState(false)
	const [reason, setReason] = useState<string>()
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the lists are read once as the dialog opens.
	useEffect(() => {
		if (!compare) return
		compare({ op: 'branches' }).then(
			(reply) => {
				if (!mounted.current) return
				if (reply?.op !== 'branches') return setBranches({ state: 'failed' })
				const others = reply.branches.filter((item) => item.name !== reply.current)
				setBranches({
					state: 'ready',
					items: others.map((item) => ({ value: item.name, label: item.name })),
				})
				const usual = others.find((item) => item.name === reply.defaultBranch) ?? others[0]
				setBranch((chosen) => chosen || (usual?.name ?? ''))
			},
			() => mounted.current && setBranches({ state: 'failed' }),
		)
		compare({ op: 'commits' }).then(
			(reply) => {
				if (!mounted.current) return
				if (reply?.op !== 'commits') return setCommits({ state: 'failed' })
				setCommits({
					state: 'ready',
					items: reply.commits.map((item) => ({
						value: item.sha,
						label: `${item.short} ${item.subject}`,
					})),
				})
				setSha((chosen) => chosen || (reply.commits[0]?.sha ?? ''))
			},
			() => mounted.current && setCommits({ state: 'failed' }),
		)
	}, [])
	const target: ReviewTargetView | undefined =
		kind === 'uncommitted'
			? { kind }
			: kind === 'branch'
				? branch
					? { kind, branch }
					: undefined
				: sha
					? { kind, sha }
					: undefined
	const start = async () => {
		if (!target || busy) return
		setBusy(true)
		setReason(undefined)
		try {
			const refused = await onStart(target)
			if (!mounted.current) return
			if (refused) setReason(refused)
			else onClose()
		} catch (failure) {
			if (mounted.current) setReason(plainErrorText(failure, 'start the review'))
		} finally {
			if (mounted.current) setBusy(false)
		}
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !busy) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup finalFocus={returnFocus} className="dialog-popup max-w-md">
						<Dialog.Title className="dialog-title">Review changes</Dialog.Title>
						<Dialog.Description className="dialog-body">
							Namzu reads the changes and reports problems with their file and line. You can also
							type /review followed by your own instructions.
						</Dialog.Description>
						<RadioGroup
							aria-label="What to review"
							className="mt-4 flex flex-col gap-3"
							value={kind}
							onValueChange={(next) => {
								setKind(next as ReviewKind)
								setReason(undefined)
							}}
						>
							{KINDS.filter((item) => compare || item.kind === 'uncommitted').map((item) => (
								<div key={item.kind} className="flex flex-col gap-2">
									{/* biome-ignore lint/a11y/noLabelWithoutControl: the radio is the label's control. */}
									<label className="flex items-start gap-2 text-sm">
										<Radio.Root
											value={item.kind}
											disabled={busy}
											className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-input outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 data-[checked]:border-foreground"
										>
											<Radio.Indicator className="size-2 rounded-full bg-foreground" />
										</Radio.Root>
										<span className="flex flex-col">
											<span>{item.label}</span>
											<span className="text-xs text-muted-foreground">{item.hint}</span>
										</span>
									</label>
									{kind === item.kind && item.kind === 'branch' && (
										<Pick
											label="Branch"
											listed={branches}
											value={branch}
											onChange={setBranch}
											disabled={busy}
										/>
									)}
									{kind === item.kind && item.kind === 'commit' && (
										<Pick
											label="Commit"
											listed={commits}
											value={sha}
											onChange={setSha}
											disabled={busy}
										/>
									)}
								</div>
							))}
						</RadioGroup>
						{reason && (
							<p role="alert" className="mt-3 text-sm text-destructive-foreground">
								{reason}
							</p>
						)}
						<div className="dialog-actions">
							<Button type="button" variant="outline" disabled={busy} onClick={onClose}>
								Cancel
							</Button>
							<Button type="button" disabled={busy || !target} onClick={() => void start()}>
								{busy ? 'Starting…' : 'Start review'}
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
