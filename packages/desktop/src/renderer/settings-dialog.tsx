import { Dialog } from '@base-ui/react/dialog'
import { LoaderCircle } from 'lucide-react'
import { type FocusEvent, type FormEvent, type ReactNode, useRef, useState } from 'react'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import './settings-dialog.css'

/**
 * A section's title with its actions at the right, on the same line and aligned with it. When the
 * column is too narrow the actions wrap under the title instead of squeezing it.
 */
export function SettingsSectionHeader({
	title,
	actions,
}: {
	title: string
	actions?: ReactNode
}) {
	return (
		<div className="settings-section-header">
			<h2 className="settings-section-title">{title}</h2>
			{actions && <div className="settings-section-actions">{actions}</div>}
		</div>
	)
}

const FIELD =
	'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])'

/** The fields a person types into: what a mistaken Escape would lose. */
const TYPED =
	'textarea, input:not([type]), input[type="text"], input[type="password"], input[type="url"], input[type="email"], input[type="number"], input[type="search"]'

/**
 * Closing a surface that holds typed text. The focused field is left first, so one that saves on
 * leaving does; then `leave` runs, unless something marked `data-unsaved` inside `popup` would be
 * dropped, which is asked about, or a save under way is refused or asks first, which keeps it open.
 */
export function useDiscardGuard(pending?: () => Promise<boolean> | undefined) {
	const popup = useRef<HTMLDivElement>(null)
	const [leaving, setLeaving] = useState<() => void>()
	// Where the person was, so "Keep editing" goes back there.
	const at = useRef<HTMLElement | null>(null)
	/** True when `leave` ran at once. */
	const guard = (leave: () => void): boolean => {
		const focused = document.activeElement
		if (focused instanceof HTMLElement) {
			if (focused.matches(TYPED)) at.current = focused
			focused.blur()
		}
		if (popup.current?.querySelector('[data-unsaved]')) {
			setLeaving(() => leave)
			return false
		}
		const writes = pending?.()
		if (writes) {
			// Asked again afterwards: something else may have been typed while this was saving.
			void writes.then((taken) => taken && guard(leave))
			return false
		}
		leave()
		return true
	}
	const question = leaving ? (
		<SettingsConfirmDialog
			copy={DISCARD_TEXT_COPY}
			onConfirm={async () => {
				setLeaving(undefined)
				leaving()
			}}
			onCancel={() => setLeaving(undefined)}
			returnFocus={() => at.current}
		/>
	) : null
	return { popup, guard, question }
}

/**
 * The one dialog every add and edit action in Settings opens: a title, one plain sentence, the
 * fields, and Cancel with the main action in the footer. Escape and Cancel close it, Enter in a
 * single-line field saves, focus starts on the first field and goes back to the button that
 * opened it, and a refusal is shown inside it. While a save is under way it stays open.
 */
export function SettingsDialog({
	title,
	description,
	submitLabel,
	submitBusyLabel,
	canSubmit = true,
	busy = false,
	error,
	wide,
	name,
	onSubmit,
	onCancel,
	onDismiss,
	returnFocus,
	dirty,
	children,
}: {
	/** For a form that keeps more than its fields show: whether closing would drop something. */
	dirty?: boolean
	title: string
	description: string
	submitLabel: string
	submitBusyLabel?: string
	canSubmit?: boolean
	busy?: boolean
	/** A refusal, in words, shown above the buttons. */
	error?: string | undefined
	wide?: boolean
	/** A stable name for tests and for the screenshots. */
	name?: string
	onSubmit: () => void
	onCancel: () => void
	/**
	 * Escape or a press outside. Absent, the dialog asks before it drops a field that no longer holds
	 * what it held when the person reached it, and otherwise cancels.
	 */
	onDismiss?: () => void
	returnFocus?: () => HTMLElement | null
	children: ReactNode
}) {
	const body = useRef<HTMLDivElement>(null)
	const [asking, setAsking] = useState(false)
	// What each field held when the person first reached it, and the one they were in last.
	const held = useRef(new Map<HTMLInputElement | HTMLTextAreaElement, string>())
	const last = useRef<HTMLElement>(null)
	const reached = (event: FocusEvent) => {
		const field = event.target as HTMLInputElement | HTMLTextAreaElement
		if (!field.matches?.(TYPED)) return
		last.current = field
		if (!held.current.has(field)) held.current.set(field, field.value)
	}
	const dismiss = () => {
		const typed =
			dirty ?? [...held.current].some(([field, was]) => field.isConnected && field.value !== was)
		if (typed) setAsking(true)
		else onCancel()
	}
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		if (canSubmit && !busy) onSubmit()
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !busy) (onDismiss ?? dismiss)()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup settings-edit-dialog"
						data-settings-edit-dialog={name}
						data-dialog-size={wide ? 'wide' : 'form'}
						initialFocus={() => body.current?.querySelector<HTMLElement>(FIELD) ?? true}
						finalFocus={returnFocus ? () => returnFocus() ?? true : undefined}
					>
						<form noValidate onSubmit={submit}>
							<Dialog.Title className="dialog-title">{title}</Dialog.Title>
							<Dialog.Description className="dialog-body">{description}</Dialog.Description>
							<div ref={body} className="settings-edit-body" onFocus={reached}>
								{children}
							</div>
							{error && (
								<p role="alert" className="settings-error settings-edit-error">
									{error}
								</p>
							)}
							<div className="dialog-actions">
								<Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
									Cancel
								</Button>
								<Button type="submit" disabled={busy || !canSubmit}>
									{busy ? (
										<LoaderCircle
											aria-hidden="true"
											className="animate-spin motion-reduce:animate-none"
										/>
									) : null}
									{busy && submitBusyLabel ? submitBusyLabel : submitLabel}
								</Button>
							</div>
						</form>
						{asking && (
							<SettingsConfirmDialog
								copy={DISCARD_TEXT_COPY}
								onConfirm={async () => onCancel()}
								onCancel={() => setAsking(false)}
								returnFocus={() => last.current}
							/>
						)}
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** A labelled field inside a settings dialog. */
export function DialogField({
	label,
	hint,
	children,
}: {
	label: string
	hint?: string
	children: ReactNode
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the field the caller passes is the label's control
		<label className="settings-edit-field">
			<span className="settings-edit-label">{label}</span>
			{children}
			{hint && <span className="settings-edit-hint">{hint}</span>}
		</label>
	)
}

/** How many characters of a long text the summary shows before it ends in an ellipsis. */
export const SUMMARY_LENGTH = 80

/** One line of a text, shortened: what a summary row shows for a setting whose text is long. */
export function summarizeText(text: string, empty = 'Not set'): string {
	const line = text.replace(/\s+/g, ' ').trim()
	if (line === '') return empty
	return line.length > SUMMARY_LENGTH ? `${line.slice(0, SUMMARY_LENGTH - 1).trimEnd()}…` : line
}

/**
 * A text setting in its row: what it says now, shortened, or "Not set", with Edit at the right.
 * Edit opens the dialog with the whole text; nothing is typed in the page.
 */
export function TextSummary({
	label,
	text,
	empty,
	disabled,
	note,
	saveText,
	title,
	description,
	placeholder,
	maxLength,
	mono,
	rows,
	error,
	onEdit,
}: {
	/** The setting's name, for the Edit button's accessible name. */
	label: string
	text: string
	empty?: string
	disabled?: boolean
	/** Said under the summary (a limit, or why it cannot be changed). */
	note?: ReactNode
	/** Saves the text; true when it was taken, false when it was refused (then `error` says why). */
	saveText: (next: string) => Promise<boolean>
	title?: string
	description: string
	placeholder?: string
	maxLength?: number
	mono?: boolean
	rows?: number
	error?: string | undefined
	/** Told as the editor opens. */
	onEdit?: () => void
}) {
	const [open, setOpen] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	return (
		<div className="settings-summary">
			<div className="settings-summary-line">
				<span
					className="settings-summary-text"
					data-empty={text.trim() === '' ? '' : undefined}
					title={text.trim() === '' ? undefined : text}
				>
					{summarizeText(text, empty)}
				</span>
				<Button
					ref={opener}
					size="sm"
					variant="outline"
					disabled={disabled}
					aria-label={`Edit ${label}`}
					onClick={() => {
						onEdit?.()
						setOpen(true)
					}}
				>
					Edit
				</Button>
			</div>
			{note && <p className="settings-note">{note}</p>}
			{open && (
				<TextEditDialog
					title={title ?? label}
					description={description}
					value={text}
					placeholder={placeholder}
					maxLength={maxLength}
					mono={mono}
					rows={rows}
					error={error}
					saveText={saveText}
					onClose={() => setOpen(false)}
					returnFocus={() => opener.current}
				/>
			)}
		</div>
	)
}

export const DISCARD_TEXT_COPY = {
	title: 'Discard your changes?',
	description: 'What you typed here has not been saved.',
	confirm: 'Discard',
	cancel: 'Keep editing',
}

/** The dialog that holds a setting's whole text, with Save and Cancel. */
export function TextEditDialog({
	title,
	description,
	value,
	placeholder,
	maxLength,
	mono,
	rows = 8,
	error,
	saveText,
	onClose,
	returnFocus,
}: {
	title: string
	description: string
	value: string
	placeholder?: string | undefined
	maxLength?: number | undefined
	mono?: boolean | undefined
	rows?: number | undefined
	error?: string | undefined
	saveText: (next: string) => Promise<boolean>
	onClose: () => void
	returnFocus?: () => HTMLElement | null
}) {
	const [draft, setDraft] = useState(value)
	const [busy, setBusy] = useState(false)
	const [refused, setRefused] = useState(false)
	const [asking, setAsking] = useState(false)
	const field = useRef<HTMLTextAreaElement>(null)
	const save = async () => {
		setBusy(true)
		setRefused(false)
		try {
			if (await saveText(draft)) onClose()
			else setRefused(true)
		} catch {
			setRefused(true)
		} finally {
			setBusy(false)
		}
	}
	return (
		<SettingsDialog
			name="text"
			title={title}
			description={description}
			submitLabel="Save"
			busy={busy}
			canSubmit={draft !== value}
			error={refused ? (error ?? 'The change was not saved.') : undefined}
			wide
			onSubmit={() => void save()}
			onCancel={onClose}
			// Escape and a press outside are easy to make by mistake: they ask before typed text is lost.
			onDismiss={() => (draft === value ? onClose() : setAsking(true))}
			{...(returnFocus ? { returnFocus } : {})}
		>
			<textarea
				ref={field}
				className={`settings-config-input settings-config-area settings-edit-area${mono ? ' settings-edit-mono' : ''}`}
				aria-label={title}
				value={draft}
				rows={rows}
				maxLength={maxLength}
				// What is being saved is what stays on the screen until it is.
				readOnly={busy}
				placeholder={placeholder ?? ''}
				spellCheck={mono ? false : undefined}
				onChange={(event) => {
					setRefused(false)
					setDraft(event.target.value)
				}}
				onKeyDown={(event) => {
					if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
						event.preventDefault()
						if (draft !== value && !busy) void save()
					}
				}}
			/>
			{asking && (
				<SettingsConfirmDialog
					copy={DISCARD_TEXT_COPY}
					onConfirm={async () => onClose()}
					onCancel={() => setAsking(false)}
					returnFocus={() => field.current}
				/>
			)}
		</SettingsDialog>
	)
}
