import type { ReactNode } from 'react'
import { SettingsCard } from './settings-row.js'
import { Select, SelectItem, SelectPopup, SelectTrigger } from './ui/select.js'

/**
 * One group on a Project settings page: a heading, a line that says what it is, and the control
 * at the right when there is one. Every page is built from these, so the headings, their spacing
 * and the card around the controls are the same on all five, and the same card the main Settings
 * draws: the title and its line outside, the controls inside.
 */
export function ProjectGroup({
	id,
	title,
	description,
	action,
	children,
}: {
	id: string
	title: string
	description?: string
	/** The control for the whole group, at the right of its heading. */
	action?: ReactNode
	children?: ReactNode
}) {
	const copy = (
		<div className="project-settings-copy">
			<h3 id={id}>{title}</h3>
			{description && <p>{description}</p>}
		</div>
	)
	return (
		<section className="project-settings-group" aria-labelledby={id}>
			{action ? (
				<div className="project-settings-line">
					{copy}
					{action}
				</div>
			) : (
				copy
			)}
			{children && (
				<SettingsCard>
					<div className="project-settings-card-body">{children}</div>
				</SettingsCard>
			)}
		</section>
	)
}

/** The same drop-down the rest of Settings uses, for a short list of named choices. */
export function ProjectSelect<T extends string>({
	label,
	value,
	options,
	disabled,
	onChange,
}: {
	label: string
	value: T
	options: readonly { value: T; label: string }[]
	disabled?: boolean
	onChange(value: T): void
}) {
	const shown = options.find((option) => option.value === value)?.label ?? ''
	return (
		<Select
			value={value}
			disabled={disabled}
			onValueChange={(next) => {
				if (options.some((option) => option.value === next)) onChange(next as T)
			}}
		>
			<SelectTrigger aria-label={label} size="sm" className="project-settings-select">
				{shown}
			</SelectTrigger>
			<SelectPopup>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectPopup>
		</Select>
	)
}
