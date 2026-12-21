# Sozvon Pro pilot

Ordinary calls and P2P remain free. Anyone with an invitation can join as a guest. Presentations and managed calls require an organizer with a verified email and an active plan.

## Hosted trial

Open **Presentation** on [Sozvon](https://sozvon.now/), request a sign-in code, then choose **Start free trial**. One verified account can start one seven-day trial. Starting it again never replenishes minutes, adds days or resets answers. The trial includes 30 minutes of transcription and five AI questions. Pro and Studio display prices and link to [dev@sozvon.now](mailto:dev@sozvon.now) for purchase inquiries. There is no automated paid activation on the site.

Enable the hosted API with `STAGE_PUBLIC_TRIAL=true` and the settings below. This flag disables the demo activation endpoint even if a development flag was set by mistake. Build the client with `STAGE_ENABLED=true`. The maintained production build shows the entry on sozvon.now. The hosted pilot uses verified mail and has no simulated checkout. Recording requires a working LiveKit Egress service. The public pilot permits a single recording at a time for up to 30 minutes per take. Video is encoded at 960 × 540 and 15 frames per second. The server checks free disk space before starting. Download any materials you want to keep within eight hours of stopping each recording.

## Pilot boundaries

Use the existing Node API and a single writer with SQLite on persistent storage. Do not start multiple API replicas against this store. Managed media uses a separate LiveKit room namespace. The anonymous endpoints must never mint credentials for it. Server state decides roles. A browser display name, color, URL or LiveKit data packet is never proof of authority.

## Run the pilot locally

Use Node 24, Docker on Linux, FFmpeg with ffprobe, and setfacl. Install dependencies with `npm run install:apps` once. Stop the regular development stack before launching this one. The local launcher needs ports 4000, 4001, 7880–7882 and 16970. The local mailbox uses ports 1025 and 8025 when both Resend and SMTP are unset. From the repository root run

```bash
npm run dev:pro
```

Open [the local client](http://127.0.0.1:4000/), choose Presentation, sign in, activate the test plan, create an event and enter. Open the public invitation in a second browser profile. The creator can see the audience before going live. Raise a hand in the second browser, go live in the first, grant the floor, then turn on the microphone in the second browser. A voice grant alone never enables the camera or screen sharing. Test promotion, revocation and reloading the guest. Use the clock in the creation dialog to return to a recent event. Opening history preserves the draft title. Choose **New meeting** to return to the draft, or **Add by link** to save an invitation from this Sozvon site. Saving a link does not grant additional rights.

### Sign in and recover meetings

Choose Presentation and enter your email. The server sends a six-digit single-use code by email. A code lasts ten minutes and permits five attempts. A server session lasts 30 days. The verified email appears above the format switch. Click it to sign out. Creating either type of Pro meeting requires a valid session, including in development. Creation is unavailable when no email transport is configured. Guests can join with their invitation alone. Private installs can require an extra organizer code independently of email verification.

To deliver codes through Resend, configure the API with a dedicated sending-only `STAGE_RESEND_API_KEY` for the verified sender domain. The default From address is `Sozvon <noreply@sozvon.now>`. Override it with `STAGE_MAIL_FROM` when using a different verified sender. Restart the pilot after setting credentials. Resend takes precedence over SMTP. Each code goes only to the requesting address.

Without Resend or external SMTP, the local launcher starts [Mailpit](http://127.0.0.1:8025/) on loopback. Use a test address and open Local inbox. All test messages stay in that shared development inbox. Test codes, sessions and ownership are isolated from real email accounts. Sign in again when switching delivery modes. Use the same address in a second browser, request a fresh code after a minute, and open the clock icon to see up to 100 created or saved meetings, ordered by when they were created or saved. The browser also shows its previous local meetings. The API resolves the owner through the session cookie. Legacy anonymous development meetings keep their original browser credential for archive access. They have no subscriber to renew them.

### Compare organizer plans

Choose **Presentation → Compare plans** before signing in. Once signed in, the plan picker opens for new accounts. For an active account choose **Plans** next to the email address. Ordinary calls, P2P and invited guests remain free. The local checkout shows proposed prices and never collects payment details or charges money.

| Pilot plan | Price in USD | Duration | Transcription | Questions about transcripts |
| --- | ---: | ---: | ---: | ---: |
| Trial | $0 | 7 days once | 30 minutes | 5 |
| Pro | $12 | 30 days | 1,200 minutes | 100 |
| Studio | $30 | 30 days | 6,000 minutes | 500 |

### Local checkout simulator

1. Select the trial or a paid plan. Confirm the test payment for a paid plan. Going back leaves the account unchanged.
2. Upgrading in the simulator starts a new period and replaces the limits. Confirming the same active plan twice leaves its expiration and usage unchanged. An expired trial cannot be claimed again.
3. Click the email to view remaining usage and **End demo access** to simulate expiry. Signing out preserves the plan and history.
4. To check expiry mid-call, open the account in a separate tab and end demo access. The current conversation and any running recording can finish. New meetings, going live, starting another take and new AI requests require an active plan belonging to the meeting owner. This also applies to co-hosts. An expired room pauses when empty. A disconnected browser counts as absent after 90 seconds. Renewal reopens the original link unless the meeting has ended. History and existing recordings retain their access rules.

The API obtains the account from the session and the meeting owner from SQLite. Demo grants are isolated from hosted grants. The demo endpoint requires the explicit development flag and a loopback bind. A hosted instance without a billing integration cannot sell plans or activate them from a browser.

### Usage

The organizer shares one allowance across rooms and co-hosts. Each successful take consumes the started minutes of audio processed for recognition. Summaries are included. One AI take can use the allowance at a time. If the file exceeds the remaining budget, the transcript covers only the beginning and the archive shows a warning. A requested audio or video recording continues. An AI-only take stops on the recorder monitor cycle. Deleting a recording does not recover its minutes. The question quota is separate from the audience Q&A.

An identical question on the same recording reuses the owner's private answer and consumes no additional allowance. Concurrent requests for the same answer share one call. Deleting a recording also removes the associated answers. The host can only ask about a recording through the provider selected for that recording. The server never retries audio on a different provider.

### Check the lobby

The meeting name generator combines playful words and a bird name. Shuffle to get another suggestion. Click the title during a meeting to rename it as organizer or host. Editing the title keeps the custom text across format switches. In the lobby, click the name to edit it. Organizers, hosts and speakers can toggle the camera to check their local video. A voice grant enables only the microphone. Viewers have no capture controls. The server checks the role again after admission before allowing publication.

Once live, the lobby shows a muted, blurred preview. During an active lobby visit the normal presence requests carry reduced 32 × 18 color frames from published video, with screen sharing taking priority. Anonymized bird tiles fill in for speakers without video. The API keeps up to four frames per meeting in memory and expires them after a few seconds. Before admission, the lobby receives no LiveKit credentials, audio, roster or rehearsal frames. A visitor counts as present only after joining.

### Moderate the meeting

Participants, Q&A and chat share the resizable side panel. Filter participants by name or raised hand, then choose the actions menu beside the participant. Above 40 people the server pages the roster and limits routine updates to presenters, the current user, reactions and counts. Q&A uses pages of 30 posts and loads comments on demand. Search by question text or author. Hosts can mark answers, hide, restore or delete questions and comments. A hidden question is omitted from published timestamps. Deleting a question also removes its comments.

### Record a segment

The organizer or a host can select the red recording icon, choose video, audio or AI, and start recording at any point in a rehearsal or live session. Go live never starts or stops recording. Starting a take confirms consent for the initiating host. Other participants with publishing rights see a bottom dialog and have 60 seconds to agree or leave. After this deadline, the server disconnects anyone who did not respond. Capture starts after all remaining publishers have agreed. Viewers do not receive a prompt. Participants joining an active take with publishing rights must confirm that specific take before entry. Promoting a viewer during capture requires consent before the server allows publishing. Other participants see the recording timer. The square Stop control finalizes just that segment. The organizer can open Recordings while the meeting continues, then play, publish or delete each segment separately. A new segment can start while an earlier one is processing. End closes the event for everyone and finalizes an active recording. Normal Leave affects one person.

The launcher uses the current development LiveKit build or a compatible local image named by `PRO_SFU_IMAGE`. It reuses the generated local API credentials, starts a loopback Redis and Egress, and stores private data under `.local/pro`. The recorder view signals readiness as soon as the room connects, even when devices are off. When everyone leaves, the recorder allows 15 seconds for reconnection before it ends the take. Egress needs a reachable ICE candidate, so the pilot lets LiveKit select the host network interface. Ctrl+C stops the pilot services. The SQLite database and saved media survive. Do not run this development setup on a public host.

### Eight-hour download window

See [admin and monitoring](admin.md) for administrator permissions, storage
volume checks and aggregate metrics.

All plans give the organizer eight hours from the end of each take to download its files and AI notes. The timer runs independently of the meeting, processing time, publication and plan changes. A transcript-only take has the same deadline. The server denies access at the deadline, including through published links. Earlier manual deletion is available to the organizer. Meeting invitations, audience Q&A and usage counters remain independent of recording deletion.

The API checks for expired takes at startup and every 15 seconds. It removes the MP4, M4A and OGG files, then deletes the recording row, its transcript, summary and cached AI answers. Failed file removals are retried. After downtime, the worker skips expired pending jobs. Older recordings without a deadline keep their previous behavior. Downloaded copies, independent backups and provider retention are outside this cleanup.

### Configuration for separate processes

| Setting | Scope | Purpose |
| --- | --- | --- |
| `STAGE_ENABLED=true` | Vite | Show the Pro entry on the home screen. |
| `STAGE_DB` | API | Absolute SQLite path. Unset disables the entire pilot API. |
| `STAGE_PUBLIC_TRIAL=true` | API | One trial per verified account. Paid plans are email inquiries. |
| `STAGE_DEMO_BILLING=true` | API | Local checkout simulator. The pilot launcher sets it with `DEV_MODE=true` and `BIND_ADDRESS=127.0.0.1`. |
| `STAGE_ACCESS_CODE` | API | Organizer access code. Never sent to guests. Optional with public trial mode. Required for recordings on other hosted installations. |
| `STAGE_RECORDINGS` | API + Egress | Private, writable shared directory at the same absolute path. Install ffmpeg and ffprobe beside the API. |
| `STAGE_RESEND_API_KEY` | API | Dedicated sending key for Sozvon. Keep it in the server environment. |
| `STAGE_SMTP_URL` and `STAGE_MAIL_FROM` | API | Alternative SMTP transport and sender address. Set both for SMTP. |
| `STAGE_TEMPLATE_URL` | API | URL of the trusted recorder.html reachable by Egress. The local launcher sets this automatically. Keep query strings out of proxy logs because Egress supplies its join token in the URL. |
| `ROUTIM_API_KEY` | API | Dedicated server credential with access to the selected Routim route. Never put this in Vite, the repository or a browser. |
| `ROUTIM_MODEL` | API | OpenAI Responses model. Defaults to `gpt-6.3-astra`. Verify audio support before switching. |
| `STAGE_GIGAAM_PYTHON` | API | Absolute path to a Python interpreter with GigaAM installed. Enables server-side recognition and selects Claude Messages for text. |
| `ROUTIM_TEXT_MODEL` | API | Claude Messages model for notes and questions with GigaAM. Defaults to `claude-haiku-5-5`. |

### Recording and processing

Participants publish their tracks to LiveKit. [Egress](https://docs.livekit.io/transport/media/ingress-egress/egress/) loads the recording layout in a dedicated browser on the server. It writes the composite to the private recording directory. The API runs FFmpeg and stores notes and transcript segments in SQLite. Anonymous P2P calls have no server recorder.

Set private values in the API environment or the ignored `apps/server/.env` and restart the pilot. Leave `ROUTIM_API_KEY` unset for recording without AI. With a key, select one processing path.

* **GigaAM on the server.** Set `STAGE_GIGAAM_PYTHON` to an environment with the `gigaam`, `torch` and `numpy` packages. Install the trusted `multilingual_large_ctc.ckpt` in the API user's `~/.cache/gigaam/` before starting. The worker uses CUDA when available, otherwise CPU. It decodes mono audio in segments of up to 23 seconds and queues jobs one at a time. Only transcript text, timing and questions go to Claude via Routim Messages. The loopback checkout simulator supports this path without an organizer code.
* **OpenAI through Routim.** Leave `STAGE_GIGAAM_PYTHON` unset. Set `STAGE_PUBLIC_TRIAL=true` or configure a private `STAGE_ACCESS_CODE`. Use a key with OpenAI Responses and audio access. The API decodes audio once. It skips muted excerpts, trims near-silent edges and sends up to 30 seconds of WAV per request. Timestamps retain the original time in the recording. Only text goes into summarization and questions. Astra uses low reasoning effort. The archive reports transcription progress and the transition to meeting notes.

For HTTP 429, 502, 503 or 504 the API can retry the affected audio excerpt twice, after 3 and 15 seconds. It respects longer Retry-After hints by stopping when the hint exceeds the retry budget. If processing stops after some speech has been transcribed, the archive shows the completed portion and its end time. The server summarizes that portion and bills only the processed minutes. Preserve the recording separately by selecting audio or video if you need the original after a provider failure.

Each take requires explicit AI selection and consent from potential publishers. A failure during local recognition never causes an audio upload to another provider. If summarization fails after recognition, the organizer can still read the transcript. The API deletes temporary AI-only audio after processing, including on failure. Review provider retention before processing confidential meetings.

### Limits of this build

The pilot uses polling, browser-specific membership and a single SQLite writer. Removing a guest revokes that browser credential. Anyone with the invitation can enter as a new viewer from a fresh browser. Bookmarks and anonymous meeting history are local. Publication exposes only the selected segment, its notes and the answers marked during that segment to everyone with the event link. Revocation cannot recall copies already downloaded. The browser fetches full recordings for playback. AI uses mixed audio, timestamps identify segment starts, and no speaker identification is promised. The transcription worker accepts recordings up to four hours. Storage quotas, real payments, permanent room aliases and live catch-up are pending. New controls have English and Russian text with English fallback.

Start the pilot with `STAGE_RESEND_API_KEY= STAGE_SMTP_URL= npm run dev:pro` to force Mailpit for the browser tests. The tests skip sign-in against external email providers. Run `TEST_STAGE=1 TEST_URL=http://127.0.0.1:4000 npx playwright test tests/stage.spec.js --project=chromium --trace=off` in apps/client with the local pilot already running. Set `TEST_CAPTURE=video` or `TEST_CAPTURE=audio` to validate the media pipeline and `TEST_STAGE_CODE` when testing a protected setup. These browser tests use generated media. They skip external AI requests by default. To test GigaAM end to end, install espeak, configure the local recognition path with a working Routim Messages key and set `TEST_GIGAAM=1`. The test publishes synthetic Russian speech, verifies the transcript and sends text to the provider for real notes and an answer. These requests may incur charges.
