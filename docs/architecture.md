# Architecture

```mermaid
flowchart LR
    B[Participant browsers] -->|HTTPS: room IDs and scoped tokens| A[Node.js API]
    B <-->|Media and room data in SFU mode| L[LiveKit SFU]
    A -->|Authenticated SFU API| L
    B <-->|WebSocket signaling in P2P mode| A
    B <-->|Direct media when ICE permits| P[Other participant browsers]
    T[Optional Telegram bot] -->|Room invitation URL| B
```

## Browser client

React renders the lobby, room, settings and chat. MobX stores room state and
preferences. Controllers adapt LiveKit SFU rooms and P2P connections to the same
UI. Nicknames, device settings, layout preferences and recent-room information
are stored in the browser. Microphone, camera and display sharing use browser
permissions; the `/design` route substitutes a local demo controller.

## What identifies a participant

* **Ordinary calls.** The [browser controller](../apps/client/src/controllers/base-room-controller.js)
  reuses a random UUID from local storage. It goes to the [token API](../apps/server/src/router/room.js)
  and identifies the participant to the media or signaling service and peers.
  The same ID can be recognized across rooms. The client keeps
  [personal preferences](../apps/client/src/data/settings-data.js) including per-peer volume locally.
  The chosen name and bird color are shared with the call.
* **API.** The [Express app](../apps/server/src/app.js) has no per-request access log.
  [P2P signaling](../apps/server/src/services/service-signaling.js) keeps room membership
  and per-address connection limits in memory. The ordinary room routes have no
  analytics event store. Check reverse proxy and LiveKit logging separately on each deployment.
* **Pro.** [Account email](../apps/server/src/services/stage-accounts.js) is used for
  sign-in, subscriptions and ownership. The [recording expiry policy](sozvon-pro.md#eight-hour-download-window)
  covers media and AI outputs. Presentation membership and audience questions have
  separate storage. Ordinary guests do not enter the Pro account database by calling.

The [browser tests](../apps/client/tests/smoke.spec.js) check the ordinary token
payload and local preferences. The [API tests](../apps/server/test/security.test.js)
check that ordinary token requests leave addresses and room URLs out of application logs.

## API and signaling

`POST /room/create` returns a random UUID room ID. Token endpoints validate room
and participant UUIDs, then issue scoped one-hour tokens. The API has CORS,
request and rate limits. WebSocket signaling validates P2P JWTs, applies an
authentication deadline and bounds payloads, connections and room sizes.
`/healthz` checks the process; `/readyz` checks the SFU connection.

The anonymous room API has no accounts, room owners, passwords, waiting-room approval
or persistent access-control list. A room link provides access. Do not treat a
UUID URL as identity verification.

## Media paths

In SFU mode, participants connect to LiveKit using scoped room tokens. LiveKit
forwards media among participants; this repository does not implement application
level end-to-end encryption for that mode. Server operators control that service.
In P2P mode, browsers negotiate connections through the signaling service, then
send media over their negotiated WebRTC paths. ICE connectivity depends on the
configured STUN/TURN infrastructure and participant networks.

## External requests and operation

The client renders bird avatars locally. The selected color is saved in browser
settings and shared as an optional six-digit hex color in the existing display
name messages over LiveKit and P2P. If the color is missing or invalid, the
client chooses a color from the participant identifier.

P2P defaults include public STUN services. Review and replace those providers
for your operating environment.

The optional Telegram bot generates UUID room links; it does not join calls or
forward media. Telegram receives bot interactions. Running the bot also updates
its profile and command list. `SITE_URL` chooses the instance used by all locales.

The product source is separate from production infrastructure. Runtime secrets,
DNS, certificates, backup/restore and rollout belong in private ops.

## Optional managed meetings

The [Pro pilot](sozvon-pro.md) has its own API under `/room/stage` and invitation
path `/stage/<uuid>`. Only the pilot API can mint a token for the prefixed
LiveKit room. The invitation confers audience access. Creating a Pro meeting requires
a verified email session and an active organizer plan. The API checks the
owner’s plan when a host starts an event, starts a recording or requests
AI processing. The public trial is activated once per verified email. Pro and Studio are available by email inquiry. The demo checkout is restricted to local development. Legacy
anonymous pilot meetings retain their original device credential for the archive.
Each guest receives a distinct credential on admission.
SQLite stores credential digests, roles and meeting state. After connecting,
each client activates its server-defined media permissions. A live role change
updates the participant in LiveKit. Neither client controls nor chat messages
authorize an action. This pilot does not alter anonymous UUID rooms or P2P.
