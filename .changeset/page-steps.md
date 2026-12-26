---
'@namzu/sdk': minor
'@namzu/cli': minor
---

`browser_act` can take several steps in one call: `action: "steps"` with a list of up to 20 acts on one page. Each step is asked about, checked and reviewed exactly as a call of its own. The batch stops at the first step that fails, needs a yes, meets a dialog or leaves the page, and says how many steps ran. In auto mode, a step only an auto-mode review could allow does not run inside a batch.
