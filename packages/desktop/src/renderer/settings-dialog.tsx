import { Dialog } from '@base-ui/react/dialog'
import { LoaderCircle } from 'lucide-react'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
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
	returnFocus,
	children,
}: {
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
	returnFocus?: () => HTMLElement | null
	children: ReactNode
}) {
	const body = useRef<HTMLDivElement>(null)
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		if (canSubmit && !busy) onSubmit()
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !busy) onCancel()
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
							<div ref={body} className="settings-edit-body">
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
					onClick={() => setOpen(true)}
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
			{...(returnFocus ? { returnFocus } : {})}
		>
			<textarea
				className={`settings-config-input settings-config-area settings-edit-area${mono ? ' settings-edit-mono' : ''}`}
				aria-label={title}
				value={draft}
				rows={rows}
				maxLength={maxLength}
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
		</SettingsDialog>
	)
}
