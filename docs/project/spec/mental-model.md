# Project Mental Model

This document captures the user's evolving mental model of the system: the **why**, the conceptual structure, and how they think about the problem space. It should contain **no implementation details or code**.

## Purpose & Motivation

Claude Comms is a **workflow orchestration system** for AI agent coordination. It manages multi-agent job execution with real-time visibility into task progress, enabling a Product Owner to collaborate with AI agents through chat-based interfaces.

The **Workflow Engine UI** is the control terminal for this orchestration—where humans observe, interact with, and guide AI agent work.

## Core Concepts

### The Quake Aesthetic Philosophy
The system's visual identity draws from id Software's Quake (1996):
- **Nine Inch Nails palette** — copper, runic metal, industrial brown (American McGee's term)
- **Lovecraftian otherworldliness** — slipgates, elder dimensions, something ancient and industrial
- **256-color constrained feel** — deliberate palette limitation creates cohesion
- **Trent Reznor influence** — textures, ambiences, whirling machine noises translated to visual rhythm

This isn't nostalgia—it's a **flavor profile** that creates gravitas and distinctiveness. The UI should feel like a control terminal in a dimension you've slipped into.

### Brand as Flavor, Not Library
The brandkit (`docs/project/guides/styleguide/brandkit.jsx`) defines aesthetic DNA:
- **Q palette** — colors with semantic roles (void=background, copper=primary, torch=highlight, etc.)
- **T tokens** — spacing, typography, animation timing
- **FONT stack** — three typefaces for different content types
- **QIcon system** — stroke-based 24x24 icons with angular/miter joins (no rounded corners)

Components in the brandkit are **examples of the flavor applied**, not a library to port. Every UI surface should be infused with this DNA, adapted to its specific purpose.

### Iconography Philosophy
The brandkit includes a complete icon system (QIcon) that should be used consistently:
- Icons are stroke-based, angular, sharp — no rounded corners
- All icons share a 24x24 viewBox
- Icons have semantic meaning tied to Quake lore (slipgate, rune, axe, armor, etc.)
- **Exception**: Harness/provider logos (Anthropic, OpenAI, Google) remain as brand logos, not replaced by QIcons

### Functionality as the Line in the Sand
Visual transformation is unlimited. Functional behavior is immutable:
- Responsive breakpoints define how the UI adapts to screen sizes
- Drawer/collapse behaviors define how users access different areas
- Information display defines what users can see and when
- Business logic defines how data flows and updates

These are **not negotiable** in a visual refresh. The aesthetic wraps around functionality; it doesn't alter it.

## System Relationships & Flows

### User → UI → Agents
1. User interacts with Workflow Engine UI (chat, job monitoring, assignment management)
2. UI displays real-time state from Convex backend
3. Agents execute jobs and report progress
4. UI surfaces progress, status, artifacts back to user

### The Machine — Roles and What Each Layer Deliberately Lacks {#mm-machine-roles}
The workflow is not the runner and the job chain; it is the user, the Steward, the PM, the crew and the Guardian operating as one loop. Each layer is shaped by what it is *denied*, and the gaps are the design:

- **User** owns intent, taste and priority. The user is the only resolver of a Block, and the only author of direction. Nothing in the machine may redefine scope on the user's behalf. A Block is therefore never silent: the PM's blocking report is handed to the Steward in the assignment's thread (the guardian-mode thread when one exists), and the Steward's read of the open questions is what the user hears, like any other Steward message. Resolving is a cook move: the answer travels as a nudge and the PM is relaunched.
- **Steward** (the Product Owner agent in the user's thread) owns the *pre-assignment* gate. The structural pass and the gap hunt happen in jam, against the mental model, before an assignment exists. The Steward then authors the north star: the one artifact that persists verbatim to every downstream job. It is also the *only* translation of intent that is checked against the user; every later gate checks alignment to the north star, not to the user. So a north star that is slightly wrong yet neither conflicts with this document nor with itself is delivered faithfully and passes every gate. That quiet scope creep is what Guardian, and the user's gut feel for assignment duration, exist to catch. The Steward is also the only layer with memory across *sessions*: auto-memory is the Steward's alone (see §Auto-Memory Is the Steward's Alone). What the Steward lacks is execution: it never runs the chain.
- **PM** adjudicates exactly one job run and inserts exactly one next group, never a chain. Each PM turn is the gate where the next brief earns its content from the run just finished; a group committed two steps ahead is a brief written blind. A group is a set of parallel peers (review, uat, document), and implement always rides alone: its result is the input the next PM needs before anything else can be briefed. It is stateless by design: it sees the north star, Artifacts and Decisions, and the latest run, and nothing else. It has no memory across cycles, so it cannot be the layer that notices a *pattern* of failure or drift. Block is the PM's stop condition on conflict: anything it cannot infer from north star plus mental model with high confidence surfaces to the user instead of being resolved locally.
- **Crew** (plan, implement, review, uat, document) execute a brief. They never insert jobs or change assignment status; their claims are inputs to the PM, never verdicts.
- **Guardian** is the Steward woken in a thread that is in guardian mode, and the *only* layer with memory across PM cycles: the thread's one session (see §One Thread, One Session). That makes it both the intent-drift detector and the circuit breaker: repeated failure, spend without progress, or a heading the user didn't ask for is Guardian's to sense and, when warranted, to nudge or ripcord. Failure counting belongs here, not in the PM. Guardian is woken at **convergence checkpoints**, not on every PM report: a stream of per-cycle updates boils the frog, each one too incremental to reveal a pattern. The checkpoint is the moment a PM believed the work could be complete and the completion reviewers said otherwise, repeated enough times to suspect thrash. Thrash usually comes from a success criterion read too literally, or from reviewers doing their job too well: each round surfaces new edges to harden that no real user would hit. Guardian's read is a single-turn verdict: converging, or thrashing on the wrong thing. It is also handed the final PM report for the executive assessment, the same one a jam/cook thread receives.

Consequence for evaluating outside workflows: a stage that another method needs (plan review gate, failure threshold, stop-on-conflict) is usually already present here in a different layer. Check the Steward and Guardian layers before concluding the machine lacks it.

**Independent assignments are non-code work.** The `independent` flag lets assignments run concurrently in the same working tree. It is reserved for research and documentation assignments that touch no code, so there is nothing to collide on. Code-touching assignments are always sequential; no file-ownership partition exists across assignments and none is needed while this holds.

### Visual Hierarchy
- **Void** — deepest background, the abyss
- **Stone** — surface containers, panels
- **Copper** — primary actions, emphasis
- **Torch** — highlights, attention
- **Fullbright accents** — status indicators (lava=danger, slime=success, teleport=special)

### Information Priority
What users need to see, in order:
1. Current job status (what's running, what's blocked)
2. Chat thread context (conversation with agents)
3. Assignment progress (overall work completion)
4. Detailed metrics (tokens, tool calls, durations) — available on demand

## User Perspective

### Primary Goals
- **Monitor agent work** — see what's happening at a glance
- **Intervene when needed** — catch problems, provide guidance
- **Feel in control** — the UI should feel like a command center, not a passive dashboard

### Expectations
- **Immersive but functional** — effects add atmosphere without impeding usability
- **Information density** — show more, not less, but with visual hierarchy
- **Responsive** — works on laptop, tablet, mobile equally well
- **Fast** — animations are ambient, not blocking

### Aesthetic Preferences
- Full effects suite (grain, scanline, flicker, pulses)
- AgentHUD-style job cards (riveted panels, stats layout)
- Three-font typography system
- Zero rounded corners (this is Quake)
- Consistent QIcon usage throughout (except harness logos)

### Job Card Mental Model (AgentHUD Pattern) {#mm-job-card-hud}
Job cards in the chain visualization should feel like Quake HUD status bars. The bars mean what the health metaphor says: they count down toward the runner's own kill deadlines, so an empty bar is a job about to die. The ceilings are the runner's timeouts, not a design constant.
- **HP (Health)** = Duration — how long the job has been running. Bar counts DOWN toward the wall-clock kill. Shows actual time, bar is visual countdown.
- **ARM (Armor)** = Idle time — how long since last activity. Bar counts DOWN toward the idle kill. When complete, armor is "full" (job is protected/done).
- **FRAGS** = Tool calls — kill count analogy. How many tools the agent has used.
- **Tokens** = Can be DMG, AMMO, or similar — design judgment for fitting the theme.
- **Status Rune** = Job state mapped to brandkit StatusRune patterns.
- **Subagents** = Mini provider icons in the subhead area.

### Job Telemetry Is a Live Progress Signal
Job metrics (tool calls, subagents, tokens, idle time) earn their keep while a job is **in flight** — they are how the user reads progress and health at a glance. Once a job is terminal, their value collapses; the result and artifacts are what matter then. Consequence: engineering effort to backfill or repair metrics retroactively (e.g., reconstructing counts from harness session logs after completion) is not worth it. When an upstream harness under-reports live telemetry, prefer accepting degraded metrics until the upstream fix over building terminal-time reconstruction.

## Security Model

### Single-User Philosophy
This system is built for a single user (the Product Owner). Security needs are simple:
- **Stop bots and crawlers** from accessing data or triggering jobs
- **Stop casual snoops** from viewing the deployed UI
- **No complex auth** — OAuth, sessions, JWTs are overkill for single-user

### Trust Boundaries
The system has five entry points with different trust levels:

| Entry Point | Location | Trust Level | Protection |
|-------------|----------|-------------|------------|
| **UI** | Vercel (public URL) | Untrusted | Password wall |
| **Convex Backend** | Cloud | Untrusted | Password on all functions |
| **Runner** | Local machine | Trusted | Reads password from config |
| **CLI** | Local machine | Trusted | Reads password from config |
| **Signal door** | Cloud (public URL) | Authenticated, untrusted by authorship | Per-source secret or the provider's signature; can only add log lines |

The Runner and CLI run on the user's machine — they're inside the perimeter. The password is just to authenticate them to Convex, not to protect them from the user.

The signal door is the one entry point whose content the user did not write. Proving who posted says nothing about who authored what was posted (see §Signals).

### Why This Matters
The Runner executes jobs using the user's API tokens (Anthropic, OpenAI, Google). An unprotected Convex backend means anyone with the URL could:
- Read chat history and job results
- Trigger jobs that consume API credits
- Potentially exfiltrate sensitive context from prompts

A simple password wall stops this without adding complexity.

## UI Mental Model — Cross-Namespace Operations Center

### Thread Management
The user's primary workflow surface is the **thread list**. Key principles:
- **All-namespace view is the default** — Threads from all namespaces shown together, sorted by most recent activity (`updatedAt`). Active threads (new messages, mode changes, assignment links) naturally bubble to the top. The user manages work across many namespaces and needs a unified view.
- **Namespace filtering is secondary** — An accordion filter (collapsed by default) above the thread list lets the user toggle namespaces on/off. Multi-select (0 selected = all). No separate namespace drawer.
- **Thread items show namespace labels** — Since threads from different namespaces are mixed, each thread item needs a namespace badge for context.
- **Unread indicators** — Threads show an unread dot (Fullbright torch-colored pulse) when messages exist after `lastReadAt`. Binary indicator — no count. Tracked via `lastReadAt` timestamp on the thread and server-enriched `latestMessageAt` from `chatThreads.listAll`.
- **Pinning is curation against recency** — Activity-sorting is the default rhythm, but important long-lived threads scroll away as new chats push them down. Pinning lets the user lift a chosen few above the churn so they're always one glance away. Pins float to the top but otherwise obey the *same* latest-activity ordering as everything else (pinning changes the tier, not the rule within a tier). Pins are **global** (cross-namespace, independent of the namespace filter) and must rank above the list cap so a pinned-but-quiet thread never falls out of the window. The affordance is minimal: a per-row pin icon, faint when off, highlighted when on — no separate pinned section.
- **Search is retrieval against forgetting** — Pinning lifts threads the user knows matter; search finds the ones they have lost. The index is the conversation itself — titles and message bodies, in the user's own words — never metadata an agent is asked to keep current. A remembered name is a stronger signal than a remembered phrase, so title matches rank above body matches. Search obeys the namespace filter like the rest of the list, but not pinning: results are ranked by relevance, not lifted by curation. The affordance is a search box above the conversations list that takes plain words — no tag or operator syntax. The Steward shares the affordance: before shaping new work it can search prior jams on the topic and pull a thread only once a hit looks relevant. It is a Steward-only recall surface, scoped to the Steward's own namespace and never injected into crew context. Lexical first; meaning-based (semantic) search is a later layer, to be reached for only if remembering a word stops being enough.

### Draft Persistence
When the user types in a chat pane and switches to another thread, the draft text must survive. Per-thread draft state stored client-side (localStorage or in-memory state keyed by threadId). This is critical for the user's multi-tasking workflow — they often start composing in one thread, jump to another for a quick message, and return.

### Scrollback Belongs to the Reader
Reading back through a thread is deliberate work — the user has scrolled up to re-read something the Steward said, often on the phone, often while the Steward is still busy. The viewport is theirs while they are there. Following the tail is a convenience for when the user is *at* the tail; it is never a right the system has over the reader's position. New activity — a reply landing, a PM post, a job starting or finishing, a reconnect re-delivering what was already there — must **signal, never yank**: a quiet "new messages" affordance the reader can take when they are ready. Switching threads is the one moment the reader expects to land at the tail.

### Message Attachments {#mm-message-attachments}
Attachments are how either side of the chat hands the other what words cannot carry. The user hands the Steward things it cannot otherwise see — a screenshot of a UI they're describing, a spreadsheet, a contract. The Steward hands back what it would otherwise have to describe — a screenshot of what it built or found, a chart, a file a crew left on disk. The channel is symmetric: a file from the Steward rides its reply, shows in the bubble the same way, and is exactly as private. Crews never speak in threads, so the Steward is the relay for anything of theirs worth showing. The chat input accepts them the way any modern chat does: drop onto the box, paste from the clipboard, or pick via a "+" button. Pending attachments are listed in the input with a per-item remove, and they are part of the draft — they survive a thread switch like the text does. Removing one before send discards it entirely; nothing lingers.

- **Attachments ride the message, not a side channel.** They are a structured part of the message in both directions, so the agent needs no new tool to be *told* about the user's — the message it already receives names each file — and the Steward's arrive inside the reply that explains them, never as an orphan bubble ahead of the words or a marker buried in its prose. Prose stays prose; the attachment list is rendered by the system, both in the bubble and in the prompt.
- **Attachments are as private as the chat they belong to.** Everything in Convex is behind the password and scoped to a namespace; attachments are no exception, because the user drops in sensitive material. There is no public-by-obscurity link for chat attachments (the APK hand-off accepts that trade because the artifact is already public; chat content is not). Fetching an attachment — by the UI or by an agent — goes through the same password gate as every other read, and the agent does it with the workflow toolkit it already holds credentials for.
- **The input's controls are grouped by kind, in a rail under the text.** Composer actions (attach, the enter-safe typing mode) sit on one side; destinations (fork, handover) sit beside send, because they are send's siblings answering the same question — where does this draft go. Destinations are always single-click peers of send, never hidden in a picker. The rail is horizontal so the input's height follows the text, not a stack of buttons: the next control joins the rail, it does not grow the column.
- **No policy cap; one transport cap.** File count and total size are the user's balance to strike against prompt sanity, the same as message length. The only limit is per-file: the gated fetch path cannot serve a file over about 20 MB, so the input warns on such a file and leaves it to the user to remove. That is the whole treatment — single user, no server-side enforcement, no chunking or workaround machinery.

### Assignment Navigation
A single thread may spawn multiple assignments over its lifetime (e.g., the Outcome Navigator creates assignment 1, then later assignment 2). The current `assignmentId` field is a "focus" pointer — it shows which assignment the UI is focused on. The `assignmentsCreated` array tracks all assignments ever linked from this thread. The user can click through them in the assignment pane to review history and switch focus.

### Agent Control
The user needs to be able to:
- **Change assignment status** from the UI (click status pill → dropdown → active/blocked/pending)
- **Kill running agents** — A button in the job detail modal sets `killRequested` on the job/chatJob. The runner (which owns the process) watches for this and terminates the agent.
- **Interrupt chat jobs** — Same kill mechanism, but the thread stays conversational so the user can send a follow-up message with more detail.

### Mid-Flight Assignment Modification

Assignments run autonomously through PM-driven job chains. But the user's understanding evolves faster than assignments complete. Two levers exist for injecting course correction without stopping or restarting work:

**PM Nudge** — A short-lived directive on the assignment, consumed by the next PM.
- Written by: the guardian (spotting gaps in PM reports), or the user directly via UI
- Read by: the next PM, at the start of their assessment
- Lifecycle: single string, overwrite semantics. PM clears after addressing. If PM can't address this round (e.g., launching review not implement), it persists for the next PM. Guardian checks before writing — clears stale, overwrites with new.
- Content: specific, verification-oriented instructions — not strategy documents. "Check that file X actually changed." "Ensure consumable resources exist, not just equipment."
- The nudge is a **communication channel into the execution loop**, not just a guardian tool. Anyone with authority can inject a directive into the next PM decision point.

**North Star Amendment** — Permanent scope modification, appended to the north star string.
- Written by: the Outcome Navigator, only under explicit user instruction. Guardian may also author a **scope clamp**: a narrowing amendment that declares edges out of scope to stop reviewer-driven thrash. Clamps only ever narrow; widening or redirecting scope remains the user's alone. The clamp exists because a nudge reaches only the next PM, while thrash is caused by reviewers, who read the north star directly.
- Read by: every PM and every job for the rest of the assignment's lifetime
- Lifecycle: append-only string concatenation. The Outcome Navigator prefixes with "Amendment N:" for tracking.
- Use when: a nudge is too big for single consumption — scope changes, new requirements, direction shifts that every future PM needs to see.

The two levers differ in weight:
| | Nudge | North Star Amendment |
|---|---|---|
| Lifespan | Consumed once | Permanent |
| Scope | Tactical verification | Strategic direction |
| Visibility | Next PM only | Every PM + every job |

### Self-Modification Awareness {#mm-self-surgery}
Claude Comms is its own upstream — changes here propagate to all client repos — and it is also a client of itself: the crew that modifies the engine are jobs running inside that engine, on a runner subscribed to the very deployment they are editing. Two stances follow:
- **Backward compatibility is non-negotiable.** Schema changes are additive (optional fields, new tables). Runner-facing mutation signatures stay stable, because a runner in a client repo may trail the server by days.
- **Engine work is self-surgery.** From inside the loop a crew member cannot deploy Convex (it swaps the engine out from under a chain mid-flight) or exercise the loop end to end (the loop is busy running them), and never restarts the runner. Live verification is structurally unavailable to the crew; for engine-touching assignments it belongs to the Steward after the chain ends, and the crew's gate is static: code review, types, unit tests and build. The UI and the Convex backend deploy on separate paths, so a UI read of a new server function must degrade gracefully in the window between the two.
- **Stopping the runner never stops its jobs.** A job outlives the runner that started it, and the next runner picks it back up. That is what lets the user update a client from a thread: the Steward restarts the runner on the user's say-so and is still heard afterwards. The Steward does it only when nothing else is in flight, the same habit the user keeps at a terminal; carrying a crew across a restart is not something the machine promises.

## One Thread, One Session {#mm-one-thread-one-session}

A chat thread has exactly one Claude session, and every mode of the thread resumes it: jam, cook and guardian alike. A mode picks the prompt and decides who gets woken; it never picks the head. Guardian checkpoint evaluations, block assessments and the final executive assessment land in the same session the user jams in, so the Steward woken at a checkpoint knows everything the user has said since the assignment started, and the Steward the user returns to remembers what Guardian judged. PM reports between checkpoints never reach the thread at all.

Isolation is a **move the user makes**, never a side effect of a mode. Fork and handover are the two moves, and the user chooses the moment and the direction of each.

The lesson behind this: an earlier design forked the session when guardian mode activated, so the assignment's weeds would not toast the jam context. Convergence checkpoints cut the weeds to a few turns per assignment, and the fork then stood in the way of the move it was protecting. One assignment per thread is the norm, and the next assignment is forked out of the thread, often mid-flight; a fork cut from a frozen pre-guardian session dropped the guardian-mode conversation, and Guardian itself never heard what the user said after the fork point. The pollution the fork prevented cost less than the amnesia it caused.

### User-Initiated Thread Fork
Forking is a conversation move: send a message *sideways* into a fresh jam thread that inherits the full conversation context but diverges from that point. Two uses: a jam surfaces a tangent worth its own thread, or the next assignment is ready while the current one is still running under guardian. Either way, branch it without polluting the original.
- **The fork carries the agent's memory, not the transcript.** Message history is not copied; the parent thread remains the authoritative scrollback, and the fork shows a pointer back to its origin. (Deliberate start-lean call — revisit copied scrollback only if its absence proves annoying in practice.)
- Forks always open in **jam mode**, carry the thread's one session in full (guardian reads included), and start with no assignment links: a clean slate with full memory.
- Claude-only: session forking is a harness primitive and only Claude has it. Forking a thread that has no session yet simply starts a fresh one — nothing inherited, nothing lost.
- Fork has a complement, **handover** (next section): fork keeps the memory and drops the transcript; handover keeps the transcript and drops the memory.

### Steward Handover
A long jam wears its session down: compactions, tool noise, dead ends the agent still half-remembers. Handover is the move for carrying on in a **fresh head with the same scrollback**. The user names a focus and points a new Steward at the previous thread, asking it to read the messages and play back its understanding of intent *before* shaping anything. That playback is the handshake — the user hears the new Steward's read first, the same check a north star gets, and corrects it cheaply before anything is built on it.
- **Handover carries the transcript by pointer, not the memory.** No session is inherited. The new Steward re-derives intent from what was actually said, which is the point; a summarising layer or a copied transcript would put a second voice between the user and the record.
- **The ask is the user's.** The handover opens with a user message in the user's own voice, stored verbatim, so what the scrollback shows is exactly what the Steward got and the playback is treated as the user's request, not a system directive.
- **The user always names the focus.** A handover without a topic is not a move; the common case is a focus *subset* of the source thread, and the empty case was deliberately dropped.
- Text and a pointer only, so it works on **any harness**. Opens in jam mode with no assignment links: the source stays the authoritative record and keeps its guardian and assessments. No note is dropped into the source thread; the user writes one themselves if needed, once they know what it should say.

## Hands-Free Voice Loop (Mobile) {#mm-hands-free-voice-loop}

The user increasingly drives jams by voice — dictating into the phone's chat input while away from a screen. The missing half was knowing when a response landed. The original framing made notifications an *audio surface*: the phone assistant reads them aloud, so each reply was re-authored into a listenable rendition. In practice the assistant is not good enough to want to use, and what actually earns its keep is the **notification itself**: the alert and its preview. The user glances at the preview and opens the web app when the message is worth reading in full. The shell's read-aloud and reply affordances remain available, but they are no longer what the channel is designed around.

- **A global audio toggle is the trigger — not read receipts.** When the user steps away, they flip the channel on: every message the Steward leaves in a thread posts as a notification immediately, whatever the thread's mode or harness, and including the message a failed, killed or timed-out chat job leaves behind. At the desk, toggle off, no pushes. Guardian checkpoint evaluations and the final executive assessment ride the channel too: a checkpoint is by definition the moment worth being interrupted for. PM reports and the user's own messages never push. Unread state stays fully decoupled: a notification does not mark the thread read, and neither does a dictated reply — the user returns to the thread to read the real message. The reverse direction is where the coupling lives: a notification is a pointer to an unread message, so it lives exactly as long as the thread is unread. Reading the thread anywhere — phone or desk — retires it from the shade; the tap itself does nothing to it, because a tap that fails to land should leave the doorbell ringing.
- **The notification is the message as written, truncated.** An earlier design forked the thread session so the agent could re-author a listenable version of its own reply. It cost a full agent run per message, added latency between reply and push, and put a second voice between the user and what was actually said. The message now goes out verbatim, markdown and all, cut at the platform's ~5k-character ceiling. No parser, no stripping, no rendition. The ceiling is Android's own notification text trim, a character limit (the 4KB byte figure belonged to FCM, which died with Firebase); even a few hundred characters would do, since the preview is what gets read and the thread holds the whole thing.
- **Tool verdicts are single-channel.** General principle, retained from the rendition era: an agent-facing tool gives one verdict per call — success is plain, failure is actionable; an informational warning attached to success is non-actionable noise that invites phantom retries. And remediation guidance rides *in the error that needs it* (progressive disclosure), never as a permanent step in the prompt template — the happy path must not pay a per-invocation context tax for the rare failure's instructions.
- **The notification is navigable.** The title carries namespace + thread topic; tapping opens that thread; an inline reply field posts the dictated reply back as a normal user message.
- **A thin native shell exists only because the web platform can't deliver this.** Reliable assistant read-aloud and inline reply require native notifications; a browser-posted web push can't provide them. The shell is **headless**: its entire job is native notifications, and a tap hands off to the installed web app at the thread. Slipgate is the doorbell; the PWA is the house. Reading, settings, drafts and attachments happen in one browser only — a second embedded browser drifts (its own storage, its own login) and splits the user's sense of where things live. Live finding: the user glances at the preview and reads in full; inline reply and read-aloud went unused, which is why the shell's remaining job is the tappable preview. The app is named **Slipgate** — short and phonetically unmistakable so the user (and their phone assistant) can reference it by voice without mishearing; on-brand as the portal between the user and this dimension when they're away from the terminal. No fallback channel: if the runner is down, the audio channel is down along with everything else, which is acceptable.
- **The sender is the namespace; the topic rides in the body.** Live-device finding: the phone assistant surfaces a notification's *sender* and body when reading aloud — never its title, so a generic sender name strips all routing context from the audio surface. Routing lives in the sender at *namespace* granularity: every thread in a project speaks as one stable contact (e.g. `claude-comms`), with the thread topic prepended to the body so the assistant still voices it. Stable contact identity is the point — it keeps the audio surface consistent, and it opens the move of *initiating* work by voice (below). The shell backs this with a real conversation identity per thread and lobby (a persistent Person the platform treats as contact-like) — that identity is what the assistant's name-resolution rides on; it is metadata only, never a message channel of its own.
- **Initiating by voice rides the reply channel — the lobby.** The assistant platform offers no way to *send a new message* to an app by voice today (the old Assistant path is legacy; its successor — **AppFunctions**, apps exposing typed operations directly to the assistant on Android 16 — is publicly documented, but the assistant's use of third-party functions remains a private preview as of 2026-09). What the assistant can do is reply to notifications, so initiation is smuggled through that: a namespace can keep a standing, silent "lobby" notification in the shade, and replying to it spawns a fresh thread instead of continuing one. Standing lobbies are **opt-in per namespace** (toggle beside the namespace's other settings, default off). Live finding: a lobby in *every* namespace over-prices the channel — the shade holds an immortal row per namespace and "read my notifications" voices each lobby as noise on the audio surface. The user arms only the few namespaces they actually initiate into by voice; the shell clears a standing lobby when its toggle flips off, so pruning needs no manual swiping. Live-device finding: the user addresses a reply target by the conversation's *name*, and the assistant resolves it — so the lobby carries its own distinct, speakable name and dictation lands where intended even with live threads from the same namespace on screen. The name is simply **"Lobby"**: namespace identity already rides the sender, so the title needn't repeat it — the layers compose ("the Lobby from claude-comms") rather than duplicate. (Resolved live-device, 2026-09-04: with lobbies from *seven* namespaces standing at once, the assistant still disambiguated the reply target correctly — multiplicity was a noise problem, never a routing one.) The lobby is dismissible but resurrected (swiping it away is a momentary gap, not a loss), and it re-arms after each use. The spawned thread echoes the dictated line as a *silent* card — the user's own words must never alert them (live finding: an alerting echo chimes your own message back at you); the card exists only as the anchor the assistant's response later appends to and alerts on. When the platform's app-tools surface goes public, direct initiation becomes the proper home and the lobby retires.
- **Notification replies are a mediated channel.** A reply may be pure dictation, or deliberately co-drafted with the phone assistant — a zero-context agent that confidently invents specifics (observed live: asked to pad a reply to 6k characters, it instead *narrated* that padding had occurred). Replies sent through this path therefore carry a short provenance prefix flagging that the text was transcribed/co-drafted with a phone assistant which may introduce transcription errors and has no knowledge of the repo. The Steward weighs oddly-registered content accordingly and confirms surprising instructions before acting. The marker is deliberately lightweight — a caution flag, not a distrust of the channel — and carries no more provenance than the Steward needs.
- **No third-party push infrastructure — Convex is the only pipe.** The shell does not use FCM/Firebase; it keeps its own live subscription to a notification feed in Convex (the same pipe the whole system already trusts) and posts local native notifications from it. Deliberate trade: a sideloaded personal app on a well-behaved device can just be allowed to keep running (battery-optimization exemption), and "app got killed = reopen it" is the same acceptable-failure posture as "runner down = bigger problems." The background subscription is scoped to the notification feed *only* — the UI's chatty telemetry subscriptions must never run in the background, or the battery cost stops being negligible. Replies ride the same pipe: a dictated reply is a direct Convex mutation from the shell.

## Signals — The Second Way In {#mm-signals}

Everything else in the machine starts with the user writing in a thread. A signal is the other shape: something happens in the world (a mail arrives, a card moves, production misbehaves), nobody asks, and the namespace's own agent takes a first look. The engine is the user's door to all their work, so what knocks on it has to land somewhere the user did not have to be watching.

- **A signal is a log line first.** It is recorded as sent, under a namespace and the source that pushed it, before anything decides what it means. Whatever the machine later makes of it is written back onto that same line, so the log is the one place to read what arrived and what was made of it.
- **Triage is its own stream, not a chat.** The first look happens outside threads, inside the client's repo, in a lean unit that is not the Steward, though it reads the Steward's memory to know who it is hearing from. A thread is one possible outcome of triage, never the container for it; the Steward appears only when something is worth the user's attention.
- **A burst is one wake.** Signals arrive in clumps, and fifty mails are far more often one incident than fifty. The engine waits for arrivals to settle, bounded so a trickle cannot postpone the look forever, and hands a namespace one batch at a time.
- **The brake is per namespace and stops the reaction, never the log.** A namespace's signals get no first look and open no thread until the user arms it, and the user can disarm it the moment a source misbehaves. The door records either way. What arrives while the brake is on is skipped for good: saving it up would replay the flood the user just stopped.
- **A signal is evidence, never direction.** Its author is an outsider, and the user remains the only author of direction (§The Machine). A signal may inform what the machine tells the user or a crew; its text is never forwarded as an instruction and never redefines scope.
- **Triage classifies; the engine acts.** The triage unit reads and judges. Whatever follows from its judgement is done by the engine, so the unit that has just read outsider text is not the one that opens a thread, starts work or answers anyone.
- **Triage answers one question: does this need a person?** It is never told what a yes leads to. It judges whether the user needs to see this, and the engine decides what follows.
- **A yes waits until a thread claims it.** The engine opens one thread for the oldest unclaimed yes and wakes the Steward there. That Steward claims every signal that is the same matter, whatever triage said of it: its read is a second pass, through a lens triage does not have, and a row that looked like nothing alone can belong to the incident. The queue drains one thread at a time, so each Steward sees what the last one took. A related signal that arrives after its thread has gone quiet opens a new thread, and the claim on the earlier row tells the new Steward which thread to read.
- **Outsider text never rides in the message that wakes the Steward.** The wake carries a reference; the Steward reads the row through the tool, already told it is evidence.
- **A signal is closed by the user's decision, not by the work that follows.** Deciding to do nothing closes it; so does agreeing to an assignment, which has its own record from there.
- **The door is the engine's; the sources are the namespace's.** One generic door serves every namespace, and each namespace registers what may post through it. A source's secret can add lines to that source's log and do nothing else, so the admin password never goes to a third party. The email inbox is the one source the engine provides to everyone.
- **A source's provider is plumbing.** A client sees a payload on a log line; it never deals with the mail provider or holds its credentials. Bulky content stays with the provider and is fetched through the engine only when the reader judges it worth opening, because most of it is junk: signature banners, tracking images.

## Non-Goals / Out of Scope

- OAuth, BetterAuth, or complex authentication (single-user system)
- Mobile-specific redesigns (maintain existing responsive behavior)
- God-mode / cross-namespace agent interrogation (parked idea — revisit when use case is clearer)

### Subscription Efficiency Principle
Real-time Convex subscriptions should only be maintained for **mutable data** — jobs/groups that are still pending or running. Terminal data (complete/failed) is immutable and should be fetched via bulk queries that rarely invalidate, not per-entity live subscriptions. This principle applies broadly: don't pay the reactive cost for data that has stopped changing.

### Execution Records vs. Filesystem State
Job execution records (groups, jobs, results, aggregated decisions, artifacts, PM messages) are a **log of how the system got here** — not the source of truth about what exists. The real state is the code on disk. This matters most for **retry semantics**: when a job group is retried, downstream execution records are cascade-deleted, but stale decisions, artifacts, and PM chat messages from earlier groups are preserved. They still accurately describe what happened and what the filesystem now reflects. The execution record is history; the code is state.

### The Stored Prompt Is a Visibility Artefact {#mm-prompt-is-visibility-artefact}
The prompt handed to an agent is kept so the human can read what the agent was told. It is never operational state: no scheduler, PM or crew decision reads it back. It therefore lives beside the job record, fetched by id when someone opens it, and never rides along in a chain walk. A chain is a log that grows without bound, and anything stored on its records is paid for by every reader of the chain.

### Assignment Memory — Artifacts and Decisions

Artifacts and Decisions are the assignment's only cross-job shared memory — injected into every future PM and every crew member's context. That reach is exactly why they carry a high signal bar: noise here is a tax on every remaining job.

- **Artifacts are a curated map, not a log.** Durable pointers — "the truth about X lives at path" — that let a future PM or crew member skip a cold-start explore, then verify at HEAD. No status, no validate results, no commit narratives: git owns history.
- **Decisions are the crew's ADR log, with the PM as scribe.** The settled choices future jobs must honor or knowingly overturn — "X over Y, because Z": the design pattern an implementer chose, the approach a reviewer recommended and the PM ratified, a scope ruling (descoped/deferred + why). The PM curates and distills but is mostly not the author. PM routing choices (which job comes next, and why) never belong here — that reasoning lives in the inserted job's context field.
- **The turn-by-turn story is never duplicated into shared memory.** It already has authoritative homes: git, the job chain, and the job contexts the PM writes. A PM's bearings, verification receipts, and adjudication of a job run evaporate with the turn — the durable residue is harvested into the map/ADR, not transcribed.
- **Append-only is deliberate.** A wayward PM cannot delete established constraints or pointers; corrections happen by appending a superseding entry, which keeps pushback visible instead of silent.

The admission test for any entry: would a future PM or crew member act differently for knowing this? If not, it doesn't belong.

### Rate-Limit Resilience
External provider usage limits (Anthropic's 5-hour and 7-day windows, Codex/OpenAI usage credits) are an operational reality that the workflow engine must handle gracefully, whichever harness a job runs on. The core principle: **a rate limit is not a failure — it's a pause.**

When a job hits a provider rate limit:
- The job enters `awaiting_retry` status — a non-terminal state that freezes the group in place
- No PM auto-spawns (the group never completes, so the cascade never starts)
- A server-side timer retries the job when the rate-limit window resets
- If the window hasn't cleared, exponential backoff kicks in (capped at 30 minutes)
- The user sees a countdown timer on the job card in the UI

This design keeps retry coordination state minimal — just `retryCount` on the job record. The Convex scheduled function handles the timer server-side (independent of runner uptime). The runner has zero retry state.

**Emergency brake:** Setting the assignment to `blocked` prevents the runner from picking up retried jobs. The Convex timer still fires and flips the job to `pending`, but the runner skips blocked assignments.

**Scope:** Detection is per-harness, the pause machinery is shared. Assignment jobs only (chat jobs fail normally — the user can re-send). No cap on total retries — keeps going at 30m intervals until the window clears.

**The pause is for the job that would otherwise be lost, not for every job.** A scarce-quota, expendable fan-out harness fails fast and is marked limited rather than pausing, because a days-long provider window on one reviewer must never hold a round hostage. Today that is the Gemini/Antigravity slot: its quota is small, its resets run to days, and its siblings cover the round. The failed job must still read as an absent reviewer, not a verdict on the work — the PM judges sibling output by what it says, so a limit wall has to say so.

**Transient provider errors are pauses too.** The same principle extends beyond usage limits: a provider-side overload (Anthropic's 529) or other transient server error is not a verdict on the job — it's the provider having a moment. These differ from rate limits in one respect: no reset time is given. So the retry starts on a short synthetic delay and the same escalating backoff takes over; everything else (pause semantics, no PM cascade, countdown, emergency brake, uncapped retries) is inherited from the rate-limit design. Two deliberate calls:
- **Detection keys on the structured error status the harness reports, never on error-message text** — the message wording drifts across CLI versions (observed in the wild); the status code is the invariant. Retry only statuses that are plausibly transient (rate-limit and server-side classes); deterministic request errors must still fail fast.
- **The retry restarts from scratch.** Session-resume retry (preserving partial work from an interrupted attempt) was considered and rejected: most overload deaths happen before meaningful work exists, and the resume machinery (continuation prompting, unresumable-session fallbacks) isn't worth buying back the occasional interrupted session. Simplicity over token thrift.

### Harness Model Configuration

The workflow engine supports three AI harnesses: Claude, Codex, and Gemini. Each harness is a different CLI binary with its own stream format, but they all accept a `--model` flag to select which model to use.

**Core principle:** The user configures which harness + model combination runs for each job type, per namespace. This is stored in Convex on the namespace record — not in local file config.

**Config shape** — Object notation. Single entry = one job. Array = fan-out to parallel jobs in a group. Model is optional — omit to use the harness's own default:
```json
{
  "default": { "harness": "claude" },
  "implement": { "harness": "claude" },
  "review": [
    { "harness": "claude" },
    { "harness": "codex" },
    { "harness": "gemini" }
  ],
  "pm": { "harness": "claude" },
  "chat": { "harness": "claude" }
}
```
The user configures specific models when they choose to via the UI settings modal (e.g., `{ "harness": "claude", "model": "claude-opus-4-6" }`).

**Key design decisions:**
- **Model string is exact CLI argument** — passed verbatim to `--model` / `-m`. No aliases, no mapping layer. The user types what the harness CLI expects.
- **Fan-out is fully flexible** — an array can contain any mix of harness+model entries, including multiple entries for the same harness with different models (e.g., three Claude models at different tiers for capability-diverse review). This flexibility belongs to the *namespace owner's config*, not to a PM's insert-time overrides.
- **Fan-out is a config affordance, not a PM one — insert-time self-fanning is repaired.** A PM is meant to hand a single fan-out job (e.g. `review`) the *complete* brief and let namespace config fan it across harnesses. Hand-rolling that fan-out — inserting one entry per reviewer in a single batch — is a mistake, not intent: it either double-fans (each entry re-expands) or pins reviewers to specific harnesses and piecemeals the brief across them. At insert time, before expansion, duplicate entries of a fan-out job type in one batch collapse back to a single canonical entry (harness/model stripped), and their contexts are reassembled (distinct contexts concatenated, exact duplicates deduped) so no reviewer loses scope. Well-formed batches are untouched — a lone fan-out entry (bare or hand-pinned) and duplicated non-fan-out types pass through unchanged; the guard is inert until the specific self-fan shape appears, and it emits a visible notice when it fires. This is the one carve-out to "explicit harness → honored as-is": on a *duplicated* fan-out job type, the pin is discarded in favor of the canonical fan-out.
- **Resolution order:** job type key → `default` key → config error.
- **Stamped at insert time** — when a job is created, `harness` and `model` are resolved from config and written onto the job record. The job is a complete execution spec. The runner doesn't need to look up config.
- **Review result anonymity** — fan-out review results are deliberately unattributed by harness/model to prevent bias in PM evaluation.
- **Namespace-scoped, not assignment-scoped** — config applies to all assignments in the namespace.
- **Convex-only** — no file-based fallback. The local `config.json` retains only connection params and timeouts.
- **UI settings modal** — namespace harness config is viewable and editable from the Workflow Engine UI.
- **Bootstrap** — default harnessDefaults are seeded during namespace init (client setup).

## Job Type Catalog

The workflow engine has a fixed set of job types, each backed by a prompt template in `.agents/tools/workflow/templates/`:

- **plan** — design work; produces an implementation plan
- **implement** — execution; writes code/changes against a plan
- **review** — independent evaluation of changes; often fan-out across harnesses
- **uat** — user-acceptance testing; manual/exploratory verification
- **pm** — product manager; assesses group output, decides next group
- **chat** — interactive conversation, not bounded by a single deliverable

Job types are referenced in the harness config (per-namespace) and stamped onto job records at insert time.

## Agent Operating Environment — Harness Override & Tooling Levers

### CLAUDE.md is the Harness-Misprompt Override Layer
`CLAUDE.md` ships with every `npx claude-comms` client install. It is the **Claude-specific auto-injected context** — so its purpose is inherently Claude-scoped, and Claude Code's harness carries the worst default habits of the supported harnesses (sed/grep/cat bans, todo noise, context bloat). The file's job is therefore to **override bad harness prompting**, not to add project rules on top of good defaults.

A concrete instance: the harness Bash guidance discourages `grep`/`sed`/`cat`/`awk` *"unless explicitly instructed."* That carve-out is the lever. CLAUDE.md **blesses read-side bash kludging wholesale** (inspection, `git show <sha>:path`, `jq`, multi-fact recon, word-diffs) — which *threads* the harness's own escape clause rather than fighting it. The seam: **read-side bash is blessed; write-side mutations still go through the dedicated Edit/Write tools** so the harness's file-state tracking and the user's review/diff affordances survive. Every captured friction in this class is read-side, so this costs nothing.

### Remove the Affordance Before Arguing With Its Prose {#mm-headless-runtime-levers}
Beneath CLAUDE.md sits a layer it cannot reach: the harness's own tool text, which sits closer to the model's decision than any injected file. Where that text promises something the runtime cannot deliver — a later turn after a backgrounded command, a monitor that will "notify" a process nobody is attending — prose loses the argument often enough to matter. The stance: **where the harness exposes a switch, the runner flips it and the affordance disappears from the model's tool surface**, so there is no phrase left to override. CLAUDE.md then shrinks to the residue config cannot remove, chiefly naming the failure shape ("a turn that ends with 'I'll do X once Y reports' never does X").

The same stance covers what the vendor attaches to the login. Connectors and skills that follow the account arrive with their own behavioural instructions ("make a hosted doc first, not a local file"), aimed at a person at a screen and written without knowledge of this workflow. **A job's tool surface is what the host's spin-up declared, never what the account happens to carry**: the runner hands the harness the host's own server list and nothing else, so a new account feature cannot reach a crew by default. Deny-listing a connector's tools is not the lever, because its instructions still arrive and now point at tools that are gone.

The runner is held to the same rule as the jobs it spawns. **Its environment and credentials are the host's, never those of the shell that happened to launch it.** A runner started from a terminal, from an agent's shell or by a Steward mid-job must come up the same, because whatever it inherits it hands to every job after it. A saved login is not a credential for an unattended host: it expires on the vendor's clock, so the host declares a long-lived token.

The set is uniform across chat and crew because what it corrects is **headlessness, not the role**: every job the runner spawns is unattended, the Steward included. The one role-dependent lever is auto-memory (next sections). The one deliberate per-kind difference is retry posture: crews get in-process retry on transient provider errors because an interrupted crew job is work lost, while a chat job fails fast because the user is the retry — they re-send, and a thread that sits silent is worse than one that says so. The harness's foreground command ceiling and the runner's own idle timer are two guards on the same wedge; the runner's must sit above the harness's so a hung command dies at the harness with a legible "timed out" rather than at the runner as a mute "stalled".

### Context Curation — Self-Discovery Over a Librarian
An earlier design used a "librarian" agent to curate the context injected into each agent. It was retired in favor of the current model: **minimal injected why-layer + mandated self-discovery** (read the mental model, tree the repo, search from there). The reason mirrors the hindsight-relevance bias: which 5% of the repo matters for a task is only knowable by traversing it — an ex-ante curator guesses no better than the agent, but a curator's misses are silent while a self-discovering agent can keep digging. The calibration mandate is the load-bearing replacement for the librarian; that's why post-hoc "most of it wasn't relevant" signal never trims it. The harness's auto-memory is deliberately not part of a crew's injected context (next section).

### Auto-Memory Is the Steward's Alone {#mm-memory-one-writer}
The harness's persistent auto-memory has exactly one author: the Steward. Signal triage reads it and never writes it. Judging whether a signal matters depends on who sent it and which business they belong to, and that is the context around the repo that memory holds and the repo does not. What triage learns came from outsider text, so it goes on the signal's log line, never into the store. The harness offers no read-only setting, so the rule is carried by triage's prompt; that is an accepted risk, the same as the rest of triage's limits.

Crews run with memory switched off. A crew has everything it needs in the north star, the assignment's Artifacts and Decisions, and the repo it self-discovers; the Steward's memory is the context *around* the repo, and injecting it into a crew is harness leakage (`principles.md` §Harness Leakage): the Steward's surroundings, other jams, who the user is, what else is in flight, landing in a unit that should only know its own work. The cost is paid twice: a crew-side read is a context tax on every job, and a crew-side write is unsupervised churn into a store the user never reviews.

Memory is the residual after the other homes. Product why belongs here, in the mental model. Harness-baked habits belong in `CLAUDE.md`. Anything a crew would need belongs in the repo's guides, and the cutover means those facts must actually live there now, not in a store crews can no longer see. What remains is Steward-only: people, businesses and entities, relationships, the user's vocabulary and stances with no repo home yet, rejected paths, and what a jam settled that landed nowhere else, with the thread as the pointer.

Two rules follow from the store being shared across concurrent Steward threads. Memory records what things *are* and *why*, never what state they are in: anything with a lifecycle gets a pointer to its authoritative record, which is read at the moment it is needed. And a memory pointer prompts a check; it never ends a line of work, because another thread may be mid-flight on the same thing. The admission test is the same signal bar as Artifacts and Decisions: would a future Steward in another thread act differently for knowing this?

### A Mandate Without a Tool Authors Friction
When an AOP step *mandates* an action but ships no tool for it, agents faithfully hand-roll the mandated recipe — and that hand-rolling is the friction. The canonical case: `AOP.VALIDATE` mandated running lint/typecheck/test/build but shipped only a four-`nohup` recipe in `repo.md`, so every agent reinvented pid-poll loops. The fix is never to suppress the symptom downstream; it's to **ship the tool the mandate already assumes exists** and retarget the mandate at it.

### Deploy-Parity Validation
Validation should exercise the project **the same way a deployment would build it**, so "green locally" cannot diverge from "deploys clean." For claude-comms specifically (which is both the upstream toolkit *and* a client of itself), this surfaced as a real gap: `pnpm build` once passed while the Vercel deploy failed. The principle is one deploy-parity build gate per client — not duplicated gates — chosen per client's actual deploy path.

## Agent Reflection Feedback Loop

A planned telemetry layer that captures **the agent's operating experience**, not its output. The premise: every job is also a usability test of its own tooling and workflow, and that signal is currently invisible.

### Two Distinct Products
- **Ergonomics reflection (v1)** — outcome-blind. About *how* the agent operated: tool friction, environment issues, repetition, mistakes, suggested improvements. Fires after every non-chat job.
- **Workflow effectiveness reflection (later)** — outcome-aware. About *what* the agent produced and whether it landed. Different lens, different timing, different downstream questions.

The two are separate features. v1 is ergonomics-only.

### Loop Shape
- A job completes (success or failure); the runner spawns a fire-and-forget reflection wrapper as a background task and moves on.
- The wrapper resurrects the agent via the captured `sessionId` using `claude --resume <sessionId> --fork-session` — the forked session is throwaway, so the original session record stays clean.
- The agent is directed to a CLI script (`reflect.ts`) that mirrors the existing assignment toolkit pattern: `--help` to learn the interface, then a single invocation with structured input. No MCP, no custom tool registration.
- The CLI validates input, denormalises job-weight metadata (namespace, harness, jobtype, tokens, duration, tool calls) onto the row at write time, and writes one record to Convex linked by `jobId`.
- No response parsing. No retry. No failure handling. The agent runs the CLI, exits.

### Reflection Content
- A 1-line description (debugging convenience — the only "what" field; everything else is "how")
- Critique of operating environment, tool friction, mistakes and their causes
- Alternative approach in hindsight
- Suggested improvements for future agents
- A **flexible boolean rubric** — a key/value map of yes/no questions about operating experience. Keys are not typed at the schema level so the question set can evolve without migrations; the v1 question list ships as a draft, expected to evolve based on real reflection data. Field omission is itself signal ("the agent had no opinion on this dimension")
- Free-form keywords (no taxonomy at v1; normalize later if needed)
- Captured automatically: `reflectionCliVersion` (const in the CLI source, bumped per push), `clientGitSha` (the consuming repo's HEAD), `engineGitSha` (the runner-side workflow engine's HEAD)

### Design Principles for Capture

Three choices in the capture shape are intentional, each protecting a different property:

**Rubric is boolean by design.** Severity withholding isn't simplicity — it's honesty. A reflector has no comparison frame for "how bad" something was. An implement job and a plan job that both burn 60% of context will both report "a lot of context" because neither has a baseline. Integer scoring inherits the same fiction. Severity, where it matters, belongs in the *phrasing* of a boolean question (e.g. "did this block you for >5 minutes?"), not as a separate dimension. If a rubric question feels like it needs severity, the question itself is too broad and should be tightened.

**Keywords are free-form by design.** Pre-enumerating closes the discovery loop on what friction *exists*. An enumerated keyword set is functionally identical to a wider rubric — same problem, different field name. Capture stays open; canonicalization happens later as a Steward task, not as a write-time constraint.

**Reflection is critical-leaning by design.** There will never be a clean entry — the prompt asks for friction, so friction will be reported. The product question is therefore not "is there a problem?" but "what is the *loudest* problem?" Frequency-across-reflections is the severity signal the system already produces. No reflector needs to grade "how bad" anything is; aggregation does that honestly via volume.

A consequence: the loudest signal can be one we choose not to act on (e.g. a harness-internal behaviour we can't remove). That's still useful — knowing what's being tolerated most loudly is decision-grade information even when the decision is "leave it."

### Sampling Budget & Engine Versioning

Reflection is a **sampling instrument, not an exhaust pipe**. Frequency-is-severity needs volume to rank honestly, but the ranking stabilises well before exhaustive capture — ~100 reflections per namespace per engine version is the signal budget; beyond that, every additional reflection taxes a job (tokens, latency) for no marginal insight.

The sampler is **self-arming so no human has to remember a toggle**: when a new engine version's first job completes in a namespace, reflection flicks on automatically; once the namespace's count for that version drifts into the 100–110 band, it flicks off automatically. The band (not a hard cap) absorbs in-flight races from concurrent jobs — a deliberately crude edge, accepted. Manual per-namespace on/off is honored everywhere *except* inside the band, and a brand-new version always starts armed. Jobs that complete while the sampler is off are stamped as skipped-disabled so the coverage self-diagnostic can distinguish "sampler off" (fine) from "pipeline broken" (alarm).

The unit of comparison is the **engine release version**, not the raw commit SHA: releases track feature pushes closely, versions are human-consumable for A/B-ing a change across namespaces, and SHA-keying would re-arm the sampler on every dev commit. SHAs stay recorded per-row for fine-grained tracing. Known capture defect this direction fixes: in consumer repos the installed `.agents` copy has no git identity of its own, so `engineGitSha` silently reported the *consumer's* HEAD — the engine version must be stamped at install time (the installer knows exactly what it fetched), not inferred at reflection time.

**The version is a sampling prop, not a causal axis.** Its job is to give the budget a reset key and a human-readable bucket label — a tax cut with a label baked in. A shift between two version buckets is *not* evidence that the release caused it: harness updates, browser-toolkit drift, model swaps and the mix of work in flight all move the aggregates on their own clocks, which the version bucket merely happens to slice. A version-to-version delta reads as "something changed around then"; only the originator walk-up (§Steward Analysis Workflow) earns a causal claim.

### Interpreting Reflection Data — Analyst Caveats

Two biases are structural to friction-only capture and must be corrected for when reading aggregates:

- **Blind to capability-as-strength.** The prompt asks for friction, so a *valued* capability never surfaces as a positive. A high count on a keyword like `kludged-bash` is **not** evidence the flexibility is bad — the system literally cannot emit "this was great." Flexibility being good and a friction keyword being loud are both true and not in tension; the friction is usually a *policy-environment conflict* (a rule bans the move while no alternative is shipped), not the capability itself.
- **Citations over-claim mandate.** Reflectors routinely narrate self-imposed diligence and inherited *harness* rules as if they were repo-authored instructions (e.g. attributing the Bash sed-ban to "CLAUDE.md" when it lives in the harness; acting on "I must verify the committed blob" when no prompt says so). Always verify a painPoint's citation against the actual artifact before treating it as the originating layer — the real originator (and therefore the lever) is often a layer up or sideways from where the reflector pointed. This is the `reflection-causal-tracing` "confabulated citations" failure mode, generalized.
- **External influences share the clock.** The fleet's tooling is not the only thing that changes between two reads of the data. Harness releases, browser-toolkit API drift, model rotations and the shape of the work in flight all show up in the aggregates without any in-repo artifact having authored them (the 2026-08 browser-toolkit drift surfaced as a UAT-only surge). Before crediting or blaming an engine change for a trend, ask what *else* moved in the same window — and slice by jobtype, where an external tool's blast radius usually shows its outline.
- **In-context data is not a retrieval cost, and injected remedies are a context tax.** Reflectors describe already-injected material (the flat Decisions record, the artifacts list) as something they had to "scroll" or "scan linearly" and ask for keyed readbacks; they describe a moving shared checkout and ask for a HEAD-plus-dirty-paths manifest in every prompt. Neither is a cost the agent actually pays — the data is in context, there is no retrieval step — and every proposed remedy *adds* prompt bytes to every future job. Price a remedy against the tax it introduces: levers that shrink or restructure inputs (file/stdin args instead of argv, a higher signal bar on decisions) survive; levers that inject more (readbacks, manifests) usually don't.
- **Hindsight-relevance bias on mandated context.** Reflectors reliably report that mandated calibration reads (mental model, `tree`, guides) were "mostly irrelevant" — *after* delivering successfully with that context on board. Relevance is only knowable post-hoc: before reading, the agent doesn't know which 5% will matter, and the mandate's value includes everything it silently ruled out. Treat "this mandated read was waste" as expected exhaust, not as a vote to trim the mandate. Calibration mandates are priced ex-ante; they are never adjusted by post-hoc relevance audits.

### Refinement Is Jam-Gated — No Autonomous Loop

Reflection output never closes its own loop. Turning aggregated friction into edits at an originating layer (templates, AOP, CLAUDE.md, prompts) happens in a **jam between the user and the Steward** — reasoning over the reflections together — never as an autonomous refine step, and not even as machine-drafted diffs handed to the user for rubber-stamping. Structural reasons:

- **Agents are poor harness authors from inside the harness.** Ironically, being an agent operating within the harness doesn't confer the perspective needed to prompt for one — a reflector reasons from a single trajectory and misattributes even the rules governing it (see confabulated citations, above).
- **Additive bias compounds into a context tax.** A self-refining loop skews additive: each agent persists what "would have helped in their scenario," and every future agent eats the accumulated prompt. The one-scenario benefit is visible to the author; the fleet-wide tax is not.
- **Hindsight-relevance whinges are not trim votes** (see analyst caveat above) — an auto-refiner would act on exactly this class of signal.

The dive's deliverable therefore stops at diagnosis + ranked remedies with identified levers. Authoring the actual edit is jam-time work.

### Job Types That Reflect
plan, implement, review, uat, pm, document. **Not chat** — chat reflection is on-demand by user request only.

Fan-out review groups: each member reflects independently, peer-blind. Reflection is job-level.

Failed jobs reflect too — failure is exactly when friction signal is highest. Failed-but-no-`sessionId` jobs (immediate harness crash) skip silently and surface in the coverage metric.

### Self-Diagnostic
Coverage rate is the health metric: terminal jobs without paired reflection records flag pipeline issues (harness crash, unresumable session, agent skipped the tool). The metric is exposed both as a single number and broken down by harness — the by-harness breakdown makes the non-Claude expected-zero visible at a glance, which prevents the headline number from being misread.

The coverage denominator starts at reflection integration time. New assignment jobs carry a denormalized optional `jobs.namespaceId`, and only terminal jobs with that field present are counted. Historical jobs are not backfilled and are not treated as missed reflections.

### Analysis Surface
The Outcome Steward (Product Owner agent, per-namespace) is the meta-reflector. The same Convex query functions that drive the reflection dashboard also power the Steward's analysis toolkit — DRY across human-facing UI and agent-facing introspection. Each project's Steward sees only its own namespace's data; cross-namespace analysis is out of scope.

**Exception under consideration:** the claude-comms Steward is a special case because this repo *is* the upstream tooling that other namespaces consume. Reflections from any namespace are largely about that shared tooling, so reading across namespaces here is closer to "looking at my own product's user feedback" than to god-mode interrogation. Whether this warrants a permanent boundary amendment or stays a Steward-authorised one-off action is open (see Open Questions).

### Structural Direction (Converging on V2)

The V1 capture splits prose into three buckets (`critique`, `alternativeApproach`, `improvements`) plus free-form top-level `keywords`. This makes aggregation lossy: keywords don't carry which prose passage justifies them, and prose isn't tagged with which theme it speaks to. Filtering the rubric or a keyword leads to a row, not to the relevant span.

V2 capture shape:

- **One narrative block per entry** — a single long-form reflection that holds rationale and context. Read on drill-down only, when an aggregated view warrants understanding why a specific entry was graded as it was.
- **An array of structured feedback items** — each item carries `{keywords, painPoint, suggestion}`. Items are leaf nodes hanging off keywords; keywords are the **join key** between items across entries.
- **Top-level `keywords` is derived at write-time** as the union of `items[].keywords`. Existing inventory + normalize tooling keep working unchanged; entry-level frequency stays the honest severity signal (counting at item-level would inflate when one entry breaks a theme into multiple items).
- **`normalizeKeywords` mutation rewrites both layers** — the top-level array AND each `items[].keywords` — keeping referential consistency with the canonical taxonomy.
- **Items semantics**: each item requires 1+ keywords; multi-keyword allowed; zero items is permitted (rare in practice if prompt bites hard enough); soft cap via prompt (3-5 typical, no schema enforcement).
- **Rubric and items are complementary, not partitioned**: rubric = fixed-cardinality presence checks (cheap to fill, hard to inflate); items = the loudest few with remedies. A friction can be hit by both layers.

### V2 Rollout Strategy (Cutover, Not Migration)

A capture-shape change is a cutover, never an in-place migration: the new shape gets its own table, and each client moves at the user's pace, so there is no moment where a trailing client's writes break.

Tooling follows the writers. Once the last client has moved, the old shape is a frozen archive: its rows are kept until the user decides to migrate or drop them, but nothing reads them day to day. A read tool left pointing at the archive answers "nothing new" without failing, which reads as a dead pipeline, so the old tools retire when the old writes stop. V1 is in that state now.

### RubricV2 — Greenfield, Evidence-Based, Framing-Led

V1 rubric was authored blind. Several questions are too broad to be answered without an implicit severity comparison (e.g. `intentInferred` fires ~98% of rows). RubricV2 is greenfield — not anchored to V1 keys.

**Focus areas the rubric must probe** (these are what the user actually cares about):
1. **Intent / context conflicts** — places where the agent has to silently reconcile incompatible steers across north star, system prompt, CLAUDE.md, AGENTS.md, prompt template, decision framework, training defaults.
2. **CLI / best-tool-for-job availability** — did the agent reach for the right CLI / registered tool, or kludge with bash because no dedicated tool exists? Did a better-fitting tool exist that the agent missed?
3. **Agent ergonomics of tools used** — input marshaling, output extraction, error message quality, schema discoverability of the tools the agent actually invoked.

**Out-of-scope as rubric signal** (not because they don't exist, but because the rubric is not the right surface):
- **Dirty-worktree state** — tooling/CI concern, not agent-experience signal. Belongs in CI hygiene, not in reflection rubric.
- **Harness-loaded questions** — anything that fires ~100% on one harness and ~0% on others is just a harness flag. Rephrase or drop.

**Data discipline**: V1 reflection data is reference, not constraint. V1 data is already biased toward what V1 reflectors knew to flag — leaning on it alone misses blind spots. Rubric questions in the three focus areas may be drafted on framing alone, with `evidenceFromV1` explicitly marked "blind spot — predict to discriminate, validate against future reflections."

**Falsifiability test** for every question: a reflector must be able to answer yes/no WITHOUT comparing to other jobs. If a baseline is needed, the question is too broad — tighten or drop.

**Discrimination test**: questions firing near 0% or near 100% are useless. Aim 10-30 questions, 30-70% expected fire rate.

**Rubric/items partition**: themes well-captured by item-keywords don't need a rubric question — items carry that signal richer. Rubric covers binary presence patterns where the remedy isn't the interesting part.

**Iteration discipline**: refinement cycles are explicitly capped (e.g., 2 max per refinement assignment). Residual gaps go in `meta.knownGaps` rather than triggering further cycles.

**A changed question is a new key.** When a question's meaning is tightened, it gets a fresh key and the old key is retired — never re-phrased in place. Rows answered under the old phrasing keep aggregating under the old key, so a trend line is never a splice of two different questions. Retired keys stay labelled in the read surfaces for as long as their rows are read. The CLI strips keys outside the live set rather than rejecting the row: a misnamed answer must not leak into aggregates, but the reflection's items and narrative are still worth keeping.

### Reflection Data Dump Utility

`.agents/tools/workflow/introspection/dump-reflections-v2.ts` writes all reflection rows from all namespaces to a single JSON file. Feeds analysis assignments without making them invoke the introspection CLI.

### Steward Analysis Workflow

The Outcome Steward runs two distinct analysis flows against reflection data, at different cadences and depths:

**Routine canonicalisation loop** (high frequency, narrow scope) — dump → inventory → cluster long-tail → edit MAPPING → apply normalize → re-inventory → read aggregates. Documented step-by-step in [`docs/project/guides/reflection-analysis-workflow.md`](../guides/reflection-analysis-workflow.md). Operates only on the keyword surface. Run when new variants accumulate (~50+ rows).

**Periodic curiosity-driven dive** (low frequency, broad scope) — uses all dimensions the rows carry: keywords AND rubric responses (boolean kvp, the most structured signal) AND narrative prose AND items[].painPoint/suggestion. Cross-correlates across namespace, harness, jobtype, time. Aims to surface unknown-unknowns: stories the priors-list wouldn't predict. Outputs a diagnosis + ranked remedy list, not just an inventory. Procedure: [`docs/project/guides/reflection-causal-tracing.md`](../guides/reflection-causal-tracing.md). Runs as an assignment, not in-thread, because the work is hours-scale and benefits from PM-driven iteration discipline.

**Principles for the periodic dive:**

The dive's deliverable is a chain of causation from observed symptom to the in-repo authoring layer that produces it to a specific lever at that layer. A finding that stops at *"this happens often"* or *"this file has the symptom"* is a lead, not a finding.

- **Originator-first.** Every promoted finding traces: **symptom** (what the data shows) → **mechanism** (the specific, named pattern producing the symptom — not a restatement of the symptom) → **originating authoring layer** (the in-repo artifact that instructs, permits, or fails-to-prevent the pattern, verified by reading the layer's actual text) → **lever** (the edit at the originating layer that would stop the friction being authored upstream). Completion test: *"if I edit the lever, does the friction stop being authored?"* — if it just suppresses the symptom while the upstream artifact still produces the broken pattern, the walk isn't done.

- **Slice patterns are a navigation compass.** Cross-tab every candidate by harness, jobtype, and namespace *independently*. Where the signal concentrates points at the authoring scope to walk up to:
  - one **harness** only → harness rules or harness-branched template sections
  - one **jobtype** only → that jobtype's prompt template
  - one **namespace** only → namespace config or project-specific files
  - **intersection** (e.g. one harness × one jobtype) → where a higher-scope rule meets a narrower task; the in-repo lever usually lives in the narrower layer, often *threading* the higher-scope rule rather than overriding it
  - **global** (across all slices) → AOP, CLAUDE.md, prompts.ts, or shared tooling

  Slice patterns are signals pointing at where the originator lives, not constraints on what can be claimed.

- **Priors are a vocabulary, not an analysis.** The known top-10 themes describe symptom-clusters — they name what we've seen before, not who authored it. A mechanism *within* a priors theme is still walkable to its originator. The priors floor prevents over-claiming novelty above the floor; it does not exempt within-floor patterns from causal tracing. *"Covered by priors"* is not a stopping condition.

- **Curiosity-driven discovery; structured completion.** Analysts follow interesting signals where they lead — no pre-defined cross-tab list. But each promoted finding must complete the originator-first walk-up before it counts as done.

- **Iteration-capped.** A hard cap (typical: 2–3 implement iterations) prevents analysis paralysis. Residual leads — symptoms surfaced but not yet walked up to an originator — go in a "known unanswered" section rather than triggering more iterations.

- **Population variance** (namespace row counts, normalization-induced count drift) is a secondary data-hygiene check, not a headline discipline.

For single-row upstream chain interrogation, neither flow applies — see [`cross-job-postmortem.md`](../guides/cross-job-postmortem.md).

### V2 Implementation Surface

The V2 capture cutover lands in a small set of files:

- `workflow-engine/convex/schema.ts` — add `reflectionsV2` table (V1 `reflections` untouched)
- `workflow-engine/convex/reflectionsV2.ts` — new module mirroring V1 module shape (insert/byJob/recent/coverageRate/gaps/normalizeKeywords), but writing the V2 shape with two-layer keyword normalization
- `.agents/tools/workflow/reflect.ts` — updated in place to write V2 shape; bumps `reflectionCliVersion` to `0.2.0`; bakes rubricV2 question keys+phrasing into `--help`
- `.agents/tools/workflow/templates/reflect.md` — replaced with reflector-POV prompt: layers framing (rubric/narrative/items), keywords-as-themes-not-locators guidance, no downstream-aggregation talk

**Deploy order matters.** Convex schema + reflectionsV2 module deploy FIRST; only after that succeeds does the local CLI flip to write V2. This way, a reflection firing during the work uses the old CLI writing to V1 (still healthy). New reflections only land in V2 after the CLI flip.

**Read-side cutover (follow-on).** Once the local CLI flips, this engine's reflections become invisible until the read surfaces catch up. The read-side cutover is hard (no parallel V1 view in the UI) and lands in:

- `workflow-engine/ui/js/components/introspection/IntrospectionDashboard.js` — swap `api.reflections.*` → `api.reflectionsV2.*`; replace V1 anchor/risk rubric label maps with rubricV2 keys + phrasings; replace ReflectionDetail prose-bucket rendering (description/critique/alternativeApproach/improvements) with narrative + items[] rendering
- `.agents/tools/workflow/introspection/dump-reflections-v2.ts`, `keywords-inventory-v2.ts`, `keywords-normalize-v2.ts` — the V2 introspection CLIs

The dashboard's anchor/risk visual split is a V1 artifact — rubricV2 is greenfield as a friction-presence detector with no anchor counterpart, so the cutover collapses to a single rubric surface unless a deliberate cluster-based partition is introduced.

**Read-side cutover (landed Phase 14).** The IntrospectionDashboard now queries
`api.reflectionsV2.*` exclusively (hard cutover — no V1 toggle). Anchor/risk
visual split collapsed into a single rubric surface because rubricV2 has no
anchor counterpart. New V2 introspection CLIs (`dump-reflections-v2.ts`,
`keywords-inventory-v2.ts`, `keywords-normalize-v2.ts`) are the only
introspection CLIs; the V1 ones retired once no client wrote V1.

## Open Questions

- ~~**Assistant read-aloud depth.**~~ Resolved (live-device, 2026-09-04): the assistant speaks the full ~5k-char body — no truncation. The rendition target stands. (One observed oddity — the assistant acted strangely when multiple undelivered messages from the *same* thread stacked — is discounted as a test artifact: in normal use each rendition is replied to or read before the next arrives.)
- **Cross-namespace reflection access for the claude-comms Steward.** Per-namespace isolation is the default, but tooling friction signal lands in *every* namespace's reflections because tooling is upstream from here. Decide whether to amend the isolation principle for this Steward only, or keep it case-by-case.
- **UI JavaScript is unlinted (parked backlog).** `workflow-engine/ui/js/` has no eslint config or type-check; the validate `build` gate's `node --check` is its *only* syntax guard (it exists precisely because a buildless static-deploy syntax error would white-screen prod uncaught). Giving the UI a real eslint pass would be strictly stronger and let the build gate shrink to file-presence + JSON-parse checks. Deferred deliberately — it's new coverage scope, not validate-CLI scope, and first-time-linting a legacy tree balloons. Revisit only if UI JS breakage recurs.
- ~~**Rubric question rework.**~~ Resolved: greenfield rubricV2 via analysis assignment (see §RubricV2 — Greenfield, Evidence-Based). Will ship together with the items+narrative shape change.
- ~~**Rollout timing for keyword-linked items.**~~ Resolved: new `reflectionsV2` table, client-by-client cutover at user's pace, V1 data preserved as an archive (see §V2 Rollout Strategy).
