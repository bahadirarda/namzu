import { type ReactNode, useId, useState } from 'react'
import { type IconComponent, InfoIcon } from './icons.js'

/**
 * The rows of one group, inside one card: a rounded box with a hairline border, a faint fill and a
 * hairline between rows. The group's title stays outside, above it.
 */
export function SettingsCard({ children, id }: { children: ReactNode; id?: string }) {
	return (
		<div className="settings-card" id={id}>
			{children}
		</div>
	)
}

/** How long a row that a search jump landed on pulses: two beats of 650 ms. */
export const ROW_PULSE_MS = 1300

/** The part of an element `pulseRow` needs, so the behaviour is tested without a page. */
export interface PulseTarget {
	setAttribute(name: string, value: string): void
	removeAttribute(name: string): void
	/** Reading this makes the browser restart an animation that is already running. */
	readonly offsetWidth?: number
}

/**
 * Pulses a row twice with the soft focus tint (no ring), so the eye finds where a search result
 * landed. A second pulse on the same row starts over; the returned function stops it early.
 */
export function pulseRow(
	row: PulseTarget,
	schedule: (done: () => void, ms: number) => unknown = (done, ms) => setTimeout(done, ms),
	cancel: (handle: unknown) => void = (handle) => clearTimeout(handle as number),
): () => void {
	row.removeAttribute('data-pulse')
	void row.offsetWidth
	row.setAttribute('data-pulse', '')
	const handle = schedule(() => row.removeAttribute('data-pulse'), ROW_PULSE_MS)
	return () => {
		cancel(handle)
		row.removeAttribute('data-pulse')
	}
}

/** One setting: its name and a line of help on the left, its control on the right. */
export function Row({
	id,
	label,
	description,
	helpOnDemand,
	meta,
	children,
	stacked,
	below,
	child,
	badge,
	action,
	managed,
}: {
	id: string
	label: string
	description?: string
	/** Only for optional explanations. Warnings, status and current values stay in view. */
	helpOnDemand?: boolean
	/** A second line under the description: the default, and when a change applies. */
	meta?: string
	children?: ReactNode
	stacked?: boolean
	/** Full width under the row: a preview of what the control does. */
	below?: ReactNode
	/** A setting that only means something under the one above it: drawn indented. */
	child?: boolean
	/**
	 * A status line under the copy, for a row whose change waits for a restart. The sentence is what
	 * is drawn; the short text stays for callers that name the wait in one or two words.
	 */
	badge?: { text: string; sentence: string }
	/**
	 * Why the value cannot be changed here (set by an organisation, a project or the environment).
	 * Drawn as a line under the copy and named as the row's description, not only as a tooltip.
	 */
	managed?: string
	/** A button for the row as a whole (Add), at the right of its name, on the same line. */
	action?: ReactNode
}) {
	const labelId = `setting-${id}-label`
	const managedId = `setting-${id}-managed`
	const helpId = useId()
	const [expanded, setExpanded] = useState(false)
	const heading = <h3 id={labelId}>{label}</h3>
	const copy = (
		<div className="settings-row-copy">
			{description && helpOnDemand ? (
				<>
					<div className="settings-row-title">
						{heading}
						<button
							type="button"
							className="settings-row-help"
							aria-label={`About ${label}`}
							title={expanded ? 'Hide details' : 'Show details'}
							aria-controls={helpId}
							aria-expanded={expanded}
							onClick={() => setExpanded((open) => !open)}
						>
							<InfoIcon aria-hidden="true" />
						</button>
					</div>
					<p id={helpId} hidden={!expanded}>
						{description}
					</p>
				</>
			) : (
				<>
					{heading}
					{description && <p>{description}</p>}
				</>
			)}
			{meta && <p data-settings-meta>{meta}</p>}
			{managed && (
				<p id={managedId} data-settings-meta data-settings-managed>
					{managed}
				</p>
			)}
			{badge && (
				<p className="settings-row-status" data-settings-status>
					{badge.sentence}
				</p>
			)}
		</div>
	)
	return (
		<div
			id={`setting-${id}`}
			className="settings-row"
			data-stacked={stacked || undefined}
			data-below={below ? '' : undefined}
			data-child={child || undefined}
			data-managed={managed ? '' : undefined}
			role={managed ? 'group' : undefined}
			aria-labelledby={managed ? labelId : undefined}
			aria-describedby={managed ? managedId : undefined}
			title={managed}
		>
			{action ? (
				<div className="settings-row-head">
					{copy}
					<div className="settings-row-action">{action}</div>
				</div>
			) : (
				copy
			)}
			{children && <div className="settings-row-control">{children}</div>}
			{below && <div className="settings-row-below">{below}</div>}
		</div>
	)
}

export function Switch({
	label,
	checked,
	disabled,
	describedBy,
	onChange,
}: {
	label: string
	checked: boolean
	disabled?: boolean
	/** The id of the element that explains the switch (read after its name by a screen reader). */
	describedBy?: string
	onChange: (value: boolean) => void
}) {
	return (
		<input
			type="checkbox"
			role="switch"
			className="settings-switch"
			aria-label={label}
			aria-checked={checked}
			aria-describedby={describedBy}
			checked={checked}
			disabled={disabled}
			onChange={(event) => onChange(event.target.checked)}
		/>
	)
}

/**
 * Two to four choices side by side, one of them chosen: a radio group drawn as one connected
 * control. The choice itself is the radio, so the keyboard and a screen reader work as for any
 * radio group. Used by the rows that pick one of a few named values.
 */
export function SegmentedControl<T extends string>({
	label,
	value,
	options,
	disabled,
	onChange,
}: {
	label: string
	/** `undefined` until the value is known: nothing is chosen and the control is disabled. */
	value: T | undefined
	options: readonly {
		value: T
		label: string
		shortLabel?: string
		Icon?: IconComponent
	}[]
	disabled?: boolean
	onChange: (value: T) => void
}) {
	const group = useId()
	return (
		<fieldset className="settings-segmented" disabled={disabled || value === undefined}>
			<legend className="sr-only">{label}</legend>
			{options.map(({ value: choice, label: text, shortLabel, Icon }) => (
				<label key={choice} className="settings-segment" title={shortLabel ? text : undefined}>
					<input
						type="radio"
						aria-label={shortLabel ? `${shortLabel}, ${text}` : undefined}
						name={group}
						value={choice}
						checked={value === choice}
						onChange={() => onChange(choice)}
					/>
					{Icon && <Icon aria-hidden="true" />}
					<span>{shortLabel ?? text}</span>
				</label>
			))}
		</fieldset>
	)
}

/** A drop-down in a row, one height with the other controls. */
export function SelectControl({
	label,
	value,
	disabled,
	onChange,
	children,
}: {
	label: string
	value: string
	disabled?: boolean
	onChange: (value: string) => void
	children: ReactNode
}) {
	return (
		<select
			className="settings-config-input settings-select"
			aria-label={label}
			value={value}
			disabled={disabled}
			onChange={(event) => onChange(event.target.value)}
		>
			{children}
		</select>
	)
}
