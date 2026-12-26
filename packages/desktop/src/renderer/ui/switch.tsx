import { cn } from '../lib/utils.js'

/**
 * The app's one switch. On is the text colour, off an outline with a muted knob; the knob's side tells
 * them apart without colour. Its look is `.settings-switch` in settings-page.css.
 */
function Switch({
	label,
	labelledBy,
	title,
	checked,
	disabled,
	describedBy,
	enter,
	onChange,
}: {
	/** The name a screen reader says; give this or `labelledBy`. */
	label?: string
	/** The id of the element that already names the switch on screen. */
	labelledBy?: string
	title?: string
	checked: boolean
	disabled?: boolean
	/** The id of the element that explains the switch (read after its name by a screen reader). */
	describedBy?: string
	/** Enter turns it over as well as Space, as on a button. */
	enter?: boolean
	onChange: (value: boolean) => void
}) {
	return (
		<input
			type="checkbox"
			role="switch"
			className="settings-switch"
			aria-label={label}
			aria-labelledby={labelledBy}
			aria-checked={checked}
			aria-describedby={describedBy}
			title={title}
			checked={checked}
			disabled={disabled}
			onChange={(event) => onChange(event.target.checked)}
			onKeyDown={(event) => {
				if (!enter || event.key !== 'Enter' || event.repeat) return
				event.preventDefault()
				event.currentTarget.click()
			}}
		/>
	)
}

/**
 * The same switch, small, to draw inside a menu row. The row is the control (a checkbox item that says
 * whether it is on); this only shows the state, so it takes no focus and no clicks of its own.
 */
function SwitchMark({ on, className }: { on: boolean; className?: string }) {
	return (
		<span
			aria-hidden="true"
			className={cn('settings-switch', className)}
			data-size="small"
			data-slot="switch-mark"
			data-on={on || undefined}
		/>
	)
}

export { Switch, SwitchMark }
