# Signals

A signal is something that happened in the world and was pushed into the engine: an email, a kanban change, a production alert. Each one lands as a row in the engine's `signals` log under a namespace, with the name of the source that sent it and the payload as sent.

This directory holds the set-up side. It is deliberately separate from the workflow CLI: a source is registered once and then posts on its own.

```bash
npx tsx .agents/tools/workflow/signals/cli.ts help
```

## Email

Every namespace has an inbox with no set-up: mail sent to `<namespace>@<receiving domain>` is logged with source `email`. Forward mail there, or point a mailbox forwarding rule at it.

The row keeps sender, recipients, subject, the text body (HTML only when there is no text part), the receiving server's SPF/DKIM/DMARC verdicts, and attachment names and sizes. Attachments themselves stay with the mail provider.

## Registering a webhook source

Run once per source, from the client repo:

```bash
npx tsx .agents/tools/workflow/signals/cli.ts source-add kanban
```

It prints the webhook URL, a secret, and a ready-made curl example. The secret is shown once and cannot be read back; store it where the source runs.

The source then posts whatever it likes:

```bash
curl -X POST 'https://<deployment>.convex.site/signals/in/<namespace>/<source>' \
  -H 'Authorization: Bearer <secret>' \
  -H 'Idempotency-Key: <event-id>' \
  -d '{"event":"card.moved","card":"Fix feed timeout","to":"Blocked"}'
```

- The body is logged verbatim, JSON or plain text, up to 512 KB.
- `Idempotency-Key` is optional. A repeat of the same key is acknowledged without a second row, so a retrying sender is safe.
- The secret can add rows for that one source in that one namespace and nothing else.

| Answer | Meaning |
|---|---|
| `200 Recorded` | Row written |
| `200 Duplicate` | Same `Idempotency-Key` seen before; no new row |
| `401` | Wrong secret, or no such namespace or source (the door does not say which) |
| `400` | Empty body or malformed path |
| `413` | Body over 512 KB |

## Housekeeping

```bash
npx tsx .agents/tools/workflow/signals/cli.ts sources              # what is registered
npx tsx .agents/tools/workflow/signals/cli.ts source-add kanban    # again = rotate the secret
npx tsx .agents/tools/workflow/signals/cli.ts source-remove kanban # revoke
npx tsx .agents/tools/workflow/signals/cli.ts log --limit 5        # recent signals
```

`email` is reserved for the engine's own mail door and cannot be registered as a source.
