# Signals

A signal is something that happened in the world and was pushed into the engine: an email, a kanban change, a production alert. Each one lands as a row in the engine's `signals` log under a namespace, with the name of the source that sent it and the payload as sent.

This directory holds the set-up side. It is deliberately separate from the workflow CLI: a source is registered once and then posts on its own.

```bash
npx tsx .agents/tools/workflow/signals/cli.ts help
```

## Email

Every namespace has an inbox with no set-up: mail sent to `<namespace>@<receiving domain>` is logged with source `email`. Forward mail there, or point a mailbox forwarding rule at it.

The row keeps sender, recipients, subject, the text body (HTML only when there is no text part), the receiving server's SPF/DKIM/DMARC verdicts, and attachment names and sizes. Attachments themselves stay with the mail provider, which keeps them for 30 days; `attachment <signalId> <attachmentId> --out <path>` downloads one on demand.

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

## Triage

Each namespace's runner takes a first look at what arrives, once triage is switched on for that namespace.

- **The brake.** Triage is off for a namespace until the user switches it on (namespace settings in the UI, "Signal triage"). While it is off the door still logs every signal, but none is triaged and no thread is opened: a signal that arrives, or is still waiting for its first look, is marked `skipped` and stays skipped when triage comes back on. A signal triage had already marked as needing a person keeps waiting and gets its thread once triage is on again.

- **One wake per burst.** After a signal arrives the engine waits for 60 seconds with no further arrivals, or 5 minutes from the first one, then hands the runner one batch of up to 25 signals. A namespace has one batch out at a time; later arrivals wait for the next.
- **The run** is a `triage` job in the client repo, using the `triage` entry of the namespace's harness config (or its default). It runs outside chat threads, like a crew member, but it can read the Steward's memory to judge who a signal is from; its prompt forbids writing to it. Its prompt is `templates/triage.md`.
- **The note** is the outcome: a first glance written onto each signal's own log line, visible in `log` and `show`. With every note triage answers one question, yes or no: does this need a person?
- **A signal left without a note** rides in one more run, then is marked `failed`.
- A namespace with triage on whose runner is not running, or predates triage, simply accumulates signals.

The triage agent's own commands:

```bash
npx tsx .agents/tools/workflow/signals/cli.ts show <signalId>                 # the full signal
npx tsx .agents/tools/workflow/signals/cli.ts note <signalId> --needs-person <yes|no> --file <path|-> # write the note
npx tsx .agents/tools/workflow/signals/cli.ts attachment <signalId> <attachmentId> --out <path>
```

## When a signal needs a person

A yes waits in a queue until a chat thread takes it on.

- **The engine opens the thread.** When a triage run ends, the engine opens one jam thread for the oldest unclaimed yes and wakes the Steward there. The opening message carries the signal's id and none of its text; the Steward reads the row with `show`.
- **The thread claims what is its matter.** The triggering signal is claimed as the thread opens. The Steward reads the log and claims any other signal that is the same matter, whatever triage said of it. A claimed row shows its thread id, so a later Steward knows where to read.
- **One thread at a time.** When that Steward's turn ends, the next unclaimed yes gets its thread, until none are left.
- **Closing.** Once the user has decided what to do, including nothing, the Steward closes the signals. Closed rows leave the default `log` view.

```bash
npx tsx .agents/tools/workflow/signals/cli.ts log                       # open signals: latest 100, last 30 days
npx tsx .agents/tools/workflow/signals/cli.ts log --days 90 --closed     # wider, closed included
npx tsx .agents/tools/workflow/signals/cli.ts claim <signalId>...        # this thread takes them on
npx tsx .agents/tools/workflow/signals/cli.ts close <signalId>...        # the user has decided
```

`claim` and `close` act for the thread in `WORKFLOW_THREAD_ID`, which a chat thread's agent already has; pass `--thread <threadId>` otherwise.

## Housekeeping

```bash
npx tsx .agents/tools/workflow/signals/cli.ts sources              # what is registered
npx tsx .agents/tools/workflow/signals/cli.ts source-add kanban    # again = rotate the secret
npx tsx .agents/tools/workflow/signals/cli.ts source-remove kanban # revoke
npx tsx .agents/tools/workflow/signals/cli.ts log --limit 5        # recent open signals
```

`email` is reserved for the engine's own mail door and cannot be registered as a source.
