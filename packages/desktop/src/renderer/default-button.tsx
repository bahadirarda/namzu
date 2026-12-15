import { UndoIcon } from './icons.js'
import { Button } from './ui/button.js'

/**
 * The small "back to default" icon every settings row shares. It exists only while a value differs
 * from its default: with nothing to put back it is hidden, so it never stands for a change
 * that is not there. Its place stays reserved.
 */
export function DefaultButton({
	label,
	defaultText,
	idle,
	lockedByLayer,
	onClick,
}: {
	label: string
	defaultText?: string
	idle?: boolean
	lockedByLayer?: boolean
	onClick: () => void
}) {
	// With nothing to put back the icon is invisible but keeps its 20 px, so the control beside it
	// never moves when a value is saved or reset.
	if (idle) return <span className="settings-default-slot" aria-hidden="true" />
	const tip = lockedByLayer
		? 'Remove my saved value'
		: defaultText
			? `Back to default · ${defaultText}`
			: 'Back to default'
	return (
		<Button
			variant="ghost-muted"
			size="icon-micro"
			className="settings-reset"
			// The button must not take the focus from a field first: leaving a field saves what is
			// typed in it, which is the opposite of asking for the default.
			onMouseDown={(event) => event.preventDefault()}
			onClick={onClick}
			aria-label={
				lockedByLayer ? `Remove your saved value for ${label}` : `Use the default for ${label}`
			}
			title={tip}
		>
			<UndoIcon aria-hidden="true" />
		</Button>
	)
}
