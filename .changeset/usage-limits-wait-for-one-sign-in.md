---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Usage limits no longer wait on sign-ins you did not ask about. `/status` answers from its own provider while another is slow, `/usage` right after it does not ask that subscription twice, and a question about one provider no longer opens the other providers' credentials.
