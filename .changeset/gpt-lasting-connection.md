---
'@namzu/openai': minor
---

GPT replies start sooner on long conversations. With a ChatGPT sign-in or an OpenAI API key, the Responses route now keeps one WebSocket open per conversation and, when a request only adds to the last one, sends just what is new. Nothing has to be set.

- It applies only to requests to `https://chatgpt.com/backend-api/codex` or `https://api.openai.com/v1` that name a conversation (`cacheKey`). Other base URLs, compatible servers, Chat Completions calls and Node 20 (which has no WebSocket) use HTTPS as before.
- A provider's first such request goes over HTTPS. The socket is used only once an answer has come from that address itself, so a `fetch` that redirects or scripts requests keeps them all on HTTPS.
- If the connection cannot be opened, or fails before a response has begun, the same request is sent over HTTPS. A response that breaks off after it has begun ends as an HTTPS one does, and the next request uses HTTPS.
- A proxy or client certificate configured through Node's global dispatcher applies to the socket as it does to `fetch`. A network that cannot upgrade the connection costs one wait of up to 15 seconds, then HTTPS for five minutes.
