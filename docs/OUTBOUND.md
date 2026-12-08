# Agents writing to an outside system (webhooks)

Agents can already READ from connected services. Step 14 lets them SEND one event to a system, in the safest way we know.

## The path of one send

1. An **administrator** connects the system (Operations, Integrations) and switches on **Allow sending** for it. Without that switch the agent's request is refused before any person is bothered.
2. A person asks, for example: "Send the event order.escalated to crm-demo". The Execution agent calls the tool `send_to_system` with a system name, an event name (`order.escalated`), a few simple fields (no nested data, 20 fields at most) and a reason.
3. The **Risk agent** scores it with fixed rules: it writes into a system we cannot undo (medium); an event about money or removing things adds more (high, so a manager must approve); big amounts and the first ever send add a little.
4. The run **pauses**. The approval shows the system, the event, the reason and the exact data that will be sent.
5. After a person approves, the server sends one `POST`:
   - JSON body: `{ event, data, sentAt, idempotencyKey }`
   - headers: `Idempotency-Key` (one per approval), `X-Event`, `X-Timestamp`, and when the system has an API key stored: `Authorization` and `X-Signature: sha256=HMAC(key, timestamp + "." + body)` so the receiver can check who sent it and that nothing changed
   - https only, private and local addresses refused (checked on every try), no redirects followed, 8 second limit, 20 KB limit
6. Temporary failures (network, timeout, 429, 5xx) are tried again up to 3 times with growing waits. A 4xx answer is not retried.
7. Every send, success or failure, is written to the **delivery log** (Operations, Integrations) and to the audit log, with the run and the approval that caused it.

## Why a send cannot happen twice

The receiver gets the same `Idempotency-Key` on every try, and the server refuses to send again once a delivery with that key is recorded as sent. Approving twice is already blocked by the approval lock.

## Limits

- At most 5 sends per run (`GUARDRAILS_MAX_SENDS_PER_RUN`).
- If a send fails after approval, the approval stays approved and the step shows the error; ask the agents again to try again (a new approval is needed).
- This version sends one event per request. There is no incoming webhook (receiving) in this step.