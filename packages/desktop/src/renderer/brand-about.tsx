import { aboutLines, readBrand } from './brand.js'

/**
 * What About says when a brand pack is in force: whose it is, who vouches for it, and that it is built on
 * Namzu. The two lines (who it is branded by, and "Built on Namzu") are Namzu's own words and a pack cannot
 * remove them; its own text, support address and legal footer sit under them.
 */
export function BrandAbout() {
	const brand = readBrand()
	if (!brand) return null
	const lines = aboutLines(brand)
	return (
		<div className="settings-brand-about" data-brand-skip data-testid="brand-about">
			{brand.logo || brand.wordmark ? (
				<img
					className="settings-brand-logo"
					src={(brand.wordmark ?? brand.logo)?.dataUrl}
					alt={brand.productName}
				/>
			) : null}
			<span className="settings-brand-name" title={brand.productName}>
				{brand.productName}
			</span>
			{lines.map((line) => (
				<p key={line} data-brand-line>
					{line}
				</p>
			))}
			{brand.aboutText ? <p>{brand.aboutText}</p> : null}
			{brand.supportUrl ? (
				<p>
					<button
						type="button"
						className="settings-link"
						onClick={() => void window.namzu?.openExternal?.(brand.supportUrl as string)}
					>
						{brand.supportUrl.replace(/^mailto:/, '')}
					</button>
				</p>
			) : null}
			{brand.legalFooter ? <p>{brand.legalFooter}</p> : null}
		</div>
	)
}
