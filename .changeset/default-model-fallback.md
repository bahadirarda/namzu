---
'@namzu/desktop': patch
'@namzu/cli': patch
---

A saved default model whose service is no longer on the computer (for example a Claude sign-in that expired) no longer makes every new or restored conversation show "This model is not set up yet". The conversation opens on the first service that is available, the model label shows the model it really uses, and one line says which sign-in is needed with Sign in and Switch model. No action is needed to keep the old behaviour; sign in again to return to the saved model.
