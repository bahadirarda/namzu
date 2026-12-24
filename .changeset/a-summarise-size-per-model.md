---
'@namzu/cli': minor
---

A size at which older messages are summarised can be kept per provider and model, under the new
top-level key `autoCompactByModel` of your own `config.yaml`, as tokens or `auto`. It holds for that
model only, not for delegated agents, and yields to `NAMZU_AUTO_COMPACT_WINDOW`, a managed size and
`/autocompact`. A size picked for a model also uses the structured strategy unless you chose one, so
nothing is shortened before it. `/context`, the footer and `/autocompact` report the size in force,
and `/autocompact` now leaves a size the environment or a managed file fixes as it is. With nothing
picked, everything behaves as before.

An older release run with `--strict-config` refuses a config that holds this key, as it does any
setting it does not know. Upgrade such a run before a size is picked.
