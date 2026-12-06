export {
	ACCENT_MIN_CONTRAST,
	ACCENT_SURFACES,
	DEFAULT_PRODUCT_NAME,
	accentTextFor,
	brandAboutLines,
	brandAgentName,
	brandName,
	brandShortName,
	brandText,
	contrastRatio,
	truncateBrandName,
} from './text.js'
export type { BrandImage, BrandSource, BrandTrust, ResolvedBrand } from './text.js'
export {
	BRAND_MANIFEST_MAX_BYTES,
	PNG_MAX_BYTES,
	PNG_MAX_SIDE,
	SVG_MAX_BYTES,
	checkBrandImage,
	parseBrandManifest,
} from './manifest.js'
export type { BrandFields, BrandIssue, BrandManifest, ParsedBrandManifest } from './manifest.js'
export {
	BRAND_PUBLISHER_KEYS,
	BRAND_VOUCHER,
	BrandPackError,
	brandTrustedKeys,
	loadBrandImages,
	toResolvedBrand,
	verifyBrandFiles,
} from './verify.js'
export type { BrandKey, PackFiles, VerifiedBrandPack } from './verify.js'
export {
	BRAND_DIR,
	BRAND_LOCAL_FILE,
	BRAND_PACK_DIR,
	brandPolicyDir,
	readPackFolder,
	resolveBrand,
} from './resolve.js'
export type { BrandResolution, ResolveBrandOptions } from './resolve.js'
