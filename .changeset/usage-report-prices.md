---
'@namzu/sdk': patch
---

Adds list prices for `google`, `deepseek` and `zen` models, so turns through them report a cost where before they reported none. DeepSeek rows carry the peak price (its off-peak price is half), so an off-peak turn is over-reported rather than under-reported. A model with no row still reports an unknown price. Each vendor in `VENDOR_RATES` now carries the `verified` date its price page was read. Nothing to change in your code.
