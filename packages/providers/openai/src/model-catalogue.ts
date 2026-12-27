/**
 * What the vendor's own model catalogue says about a model released after this build, for an API
 * key on the vendor's own endpoint.
 *
 * The public `/models` listing names ids and nothing else. The catalogue the vendor's own coding
 * client reads states the window, the compaction threshold and the speed tiers of each model, and
 * that client asks it with an API key too. It is asked here only for a model this build knows
 * nothing about, so the answers for the models it does know are unchanged and no request is made
 * for them.
 */

import { createHash } from 'node:crypto'
import { attributionHeaders } from '@namzu/sdk'
import OpenAI from 'openai'

import type { FastTier } from './fast-mode.js'
import { CODEX_DEFAULT_BASE_URL } from './images.js'
import { subscriptionLimits, subscriptionSpeedTiers } from './model-limits.js'

/** The `client_version` the list is asked with: above every release, so no model is held back. */
export const CATALOGUE_CLIENT_VERSION = '1.0.0'

/** The most one read may take before the model is left unknown. */
const CATALOGUE_TIMEOUT_MS = 5_000
/** How long a failed read is remembered, so a reply does not wait for it every time. */
const CATALOGUE_RETRY_MS = 60_000
/** How old a catalogue may be before it is read again for a model it does not list. */
const CATALOGUE_REFRESH_MS = 10 * 60_000

const DATE_SUFFIX = /-\d{4}-\d{2}-\d{2}$/

/** What one catalogue row states. */
export interface CatalogueFacts {
	readonly contextWindow?: number
	readonly autoCompactTokenLimit?: number
	/** `[]` means the row offers none; absent means the row does not say. */
	readonly speedTiers?: readonly FastTier[]
}

interface Kept {
	rows?: Map<string, CatalogueFacts>
	/** When `rows` were read, ms since the epoch. */
	readAt?: number
	pending?: Promise<void>
	retryAt: number
}

/** Kept for the life of the process, by a digest of the key and what routes it: never the key. */
const keptByKey = new Map<string, Kept>()

export interface CatalogueCredential {
	readonly apiKey: string
	readonly organization?: string
	readonly project?: string
}

export class ModelCatalogue {
	private readonly credential: CatalogueCredential
	private readonly kept: Kept

	constructor(credential: CatalogueCredential) {
		this.credential = credential
		const key = createHash('sha256')
			.update(JSON.stringify([credential.apiKey, credential.organization, credential.project]))
			.digest('hex')
		let kept = keptByKey.get(key)
		if (!kept) {
			kept = { retryAt: 0 }
			keptByKey.set(key, kept)
		}
		this.kept = kept
	}

	/** What the catalogue said; `undefined` while it has not answered or does not list the model. */
	facts(model: string): CatalogueFacts | undefined {
		const id = model.toLowerCase()
		return this.kept.rows?.get(id) ?? this.kept.rows?.get(id.replace(DATE_SUFFIX, ''))
	}

	/**
	 * Ask once and keep the answer. A failure is remembered for a short while and never thrown;
	 * only the caller's own abort propagates. With `waitMs` the caller stops waiting after that
	 * long while the read goes on. A list that lacks `model`, or says nothing about its speed, is
	 * read again once it is old: the model may have been released or completed since.
	 */
	async load(
		signal?: AbortSignal,
		{ waitMs, model }: { waitMs?: number; model?: string } = {},
	): Promise<void> {
		signal?.throwIfAborted()
		const kept = this.kept
		if (Date.now() < kept.retryAt) return
		if (
			kept.rows &&
			(model === undefined ||
				this.facts(model)?.speedTiers !== undefined ||
				Date.now() < (kept.readAt ?? 0) + CATALOGUE_REFRESH_MS)
		)
			return
		kept.pending ??= this.read().finally(() => {
			kept.pending = undefined
		})
		if (!signal && waitMs === undefined) return kept.pending
		let stop: (() => void) | undefined
		let timer: ReturnType<typeof setTimeout> | undefined
		const left = new Promise<void>((resolve, reject) => {
			if (waitMs !== undefined) timer = setTimeout(resolve, waitMs)
			stop = () => reject(signal?.reason)
			signal?.addEventListener('abort', stop, { once: true })
		})
		try {
			await Promise.race([kept.pending, left])
		} finally {
			if (timer) clearTimeout(timer)
			if (stop) signal?.removeEventListener('abort', stop)
		}
	}

	private async read(): Promise<void> {
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), CATALOGUE_TIMEOUT_MS)
		try {
			const client = new OpenAI({
				apiKey: this.credential.apiKey,
				baseURL: CODEX_DEFAULT_BASE_URL,
				organization: this.credential.organization ?? null,
				project: this.credential.project ?? null,
				maxRetries: 0,
				defaultHeaders: attributionHeaders(),
			})
			const response = (await client.get(`/models?client_version=${CATALOGUE_CLIENT_VERSION}`, {
				signal: controller.signal,
			})) as { models?: unknown }
			if (!Array.isArray(response?.models)) throw new Error('not a model catalogue')
			const rows = new Map<string, CatalogueFacts>()
			for (const value of response.models as unknown[]) {
				if (typeof value !== 'object' || value === null) continue
				const item = value as Record<string, unknown>
				if (typeof item.slug !== 'string' || !item.slug || item.supported_in_api === false) continue
				// A row that says nothing about speed leaves it not known, never "none".
				const speedStated =
					Array.isArray(item.service_tiers) || Array.isArray(item.additional_speed_tiers)
				rows.set(item.slug.toLowerCase(), {
					...subscriptionLimits(item),
					...(speedStated ? { speedTiers: subscriptionSpeedTiers(item) } : {}),
				})
			}
			this.kept.rows = rows
			this.kept.readAt = Date.now()
		} catch {
			this.kept.retryAt = Date.now() + CATALOGUE_RETRY_MS
		} finally {
			clearTimeout(timer)
		}
	}
}
