import type { ReactNode } from 'react'
import { Row, SettingsCard } from './settings-row.js'
import { Select, SelectItem, SelectPopup, SelectTrigger } from './ui/select.js'

/**
 * One group on a Project settings page. A group with one control of its own is a row, as the app's
 * Settings draws one; a group of pieces is a heading and a line with its controls in the card under
 * them.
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
	return (
		<section
			className="project-settings-group"
			aria-labelledby={action ? `setting-${id}-label` : id}
		>
			{action ? (
				<SettingsCard>
					<Row id={id} label={title} description={description}>
						{action}
					</Row>
				</SettingsCard>
			) : (
				<div className="project-settings-copy">
					<h3 id={id} className="settings-section-title">
						{title}
					</h3>
					{description && <p className="settings-help">{description}</p>}
				</div>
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
