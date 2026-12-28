import { Children, Fragment, type ReactNode, isValidElement, useState } from 'react'
import { cn } from '../lib/utils.js'
import {
	Select,
	SelectGroup,
	SelectGroupLabel,
	SelectItem,
	SelectPopup,
	SelectTrigger,
	SelectValue,
} from './select.js'

interface Choice {
	value: string
	label: ReactNode
	disabled?: boolean
	/** This choice is the one in force when nothing is chosen. */
	isDefault?: boolean
	/** What the choice means, under its name. */
	note?: string
}
interface ChoiceGroup {
	heading?: string
	choices: Choice[]
}

/** The `<option>` and `<optgroup>` children, in the order they are written. */
function groupsOf(children: ReactNode): ChoiceGroup[] {
	const groups: ChoiceGroup[] = []
	let loose: ChoiceGroup | undefined
	const read = (node: ReactNode, into?: ChoiceGroup) => {
		for (const child of Children.toArray(node)) {
			if (!isValidElement(child)) continue
			const props = child.props as {
				value?: string | number
				label?: string
				disabled?: boolean
				children?: ReactNode
				'data-default'?: boolean
				'data-note'?: string
			}
			if (child.type === Fragment) read(props.children, into)
			else if (child.type === 'optgroup') {
				const group: ChoiceGroup = { heading: props.label, choices: [] }
				groups.push(group)
				loose = undefined
				read(props.children, group)
			} else if (child.type === 'option') {
				let group = into ?? loose
				if (!group) {
					loose = { choices: [] }
					group = loose
					groups.push(group)
				}
				group.choices.push({
					value: String(props.value ?? props.children),
					label: props.children,
					disabled: props.disabled,
					isDefault: props['data-default'],
					note: props['data-note'],
				})
			}
		}
	}
	read(children)
	return groups
}

/**
 * A drop-down that looks like the fields beside it and opens the app's own list. It is written like a
 * `<select>`, with `<option>` and `<optgroup>` children; a `name` puts its value in the form around it.
 * An option's `data-default` marks it in the open list, and `data-note` is said under it there; the
 * closed field shows the name alone.
 */
export function FieldSelect({
	label,
	value,
	defaultValue,
	disabled,
	name,
	className,
	onChange,
	repeats,
	children,
}: {
	label: string
	value?: string | number
	defaultValue?: string | number
	disabled?: boolean
	name?: string
	className?: string
	onChange?: (value: string) => void
	/** Picking the value already shown says it again, where saying it is itself a choice. */
	repeats?: boolean
	children: ReactNode
}) {
	const groups = groupsOf(children)
	const choices = groups.flatMap((group) => group.choices)
	const [held, setHeld] = useState(() =>
		defaultValue === undefined ? undefined : String(defaultValue),
	)
	const asked = value === undefined ? held : String(value)
	// A value the list does not hold shows the first choice, as a `<select>` does.
	const chosen = choices.find((choice) => choice.value === asked) ?? choices[0]
	const item = (choice: Choice) => (
		<SelectItem key={choice.value} value={choice.value} disabled={choice.disabled}>
			{choice.isDefault || choice.note ? (
				<span className="field-select-choice">
					<span>
						{choice.label}
						{choice.isDefault && <span className="field-select-default">Default</span>}
					</span>
					{choice.note && <span className="field-select-note">{choice.note}</span>}
				</span>
			) : (
				choice.label
			)}
		</SelectItem>
	)
	return (
		<Select
			value={chosen?.value ?? ''}
			name={name}
			disabled={disabled}
			onValueChange={(next, details) => {
				if (typeof next !== 'string') return
				// Typing on the closed field can land on a disabled choice, and the chosen one can be
				// picked again. Neither is a change.
				if (next === chosen?.value && !repeats) return
				if (choices.find((choice) => choice.value === next)?.disabled) return details.cancel()
				setHeld(next)
				onChange?.(next)
			}}
		>
			<SelectTrigger
				aria-label={label}
				className={cn('settings-config-input field-select', className)}
			>
				{/* An empty value is a choice here ("Default"), not a field nobody has filled. */}
				<SelectValue className="data-placeholder:text-foreground">{chosen?.label}</SelectValue>
			</SelectTrigger>
			<SelectPopup>
				{groups.map((group, index) =>
					group.heading === undefined ? (
						// biome-ignore lint/suspicious/noArrayIndexKey: an unnamed group has only its place
						<Fragment key={index}>{group.choices.map(item)}</Fragment>
					) : (
						<SelectGroup key={group.heading}>
							<SelectGroupLabel>{group.heading}</SelectGroupLabel>
							{group.choices.map(item)}
						</SelectGroup>
					),
				)}
			</SelectPopup>
		</Select>
	)
}
