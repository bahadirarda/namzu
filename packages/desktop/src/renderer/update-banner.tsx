import type { UpdateState } from '../shared/update-protocol.js'
import { Button } from './ui/button.js'
import { type UpdateBannerAction, updateBannerModel } from './update-model.js'
import './update-banner.css'

const actionLabel: Record<UpdateBannerAction, string> = {
	restart: 'Restart now',
	retry: 'Try again',
	'close-copies': 'Close it and update',
	later: 'Later',
}

/**
 * The quiet line shown while an update is ready. It is not a dialog: it takes no focus, covers
 * nothing but its own strip and never stops the person's work.
 */
export function UpdateBanner({
	state,
	onAction,
}: {
	state: UpdateState
	onAction: (action: UpdateBannerAction) => void
}) {
	const model = updateBannerModel(state)
	if (!model) return null
	return (
		<section className="update-banner" data-update-banner="" aria-label="Update">
			<output className="update-banner-text">{model.text}</output>
			<div className="update-banner-actions">
				{model.actions.map((action, index) => (
					<Button
						key={action}
						size="sm"
						variant={index === 0 ? 'default' : 'ghost'}
						onClick={() => onAction(action)}
					>
						{actionLabel[action]}
					</Button>
				))}
			</div>
		</section>
	)
}
