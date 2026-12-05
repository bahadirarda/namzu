---
'@namzu/sdk': patch
---

`web_fetch` is safer and quieter on pages that do not cooperate. A corrupt compressed body can no longer end the process through an unhandled decoder error; a site that refuses with a 4xx or an out-of-range status (such as 999) is not asked again for five minutes, and the model is told so; an image or other non-text type is named as such instead of shown as garbled text; and when no model is wired to read the page, or it fails, the page text is cut to 48,000 characters with a line saying no answer was made and the `offset` to read on from. Requests now carry a user agent (`Namzu-User/<version>`), so sites that refuse a request without one, Wikipedia among them, answer the page instead of 403. Nothing for a caller to change.
