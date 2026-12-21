# Sozvon admin and Prometheus

The API can export metrics without enabling the administrator UI. Both features
are off by default. Keep all settings below in the server environment. The
client bundle never needs a monitoring address, token or administrator list.

## Enable the panel

1. Configure [Sozvon Pro](sozvon-pro.md) with a persistent `STAGE_DB` and an
   email sender. The UI uses the existing Pro email sign-in. A subscription
   is unnecessary for the administrator. The shared development Mailpit
   mailbox cannot enable administrator access.
2. Set `ADMIN_EMAILS=admin@example.test` to your own verified login address.
   Multiple addresses are comma-separated. Set `ALLOWED_ORIGINS` to the exact
   browser origin including scheme and any non-default port. Use a private
   deployment configuration and a separate database for test billing.
3. For a private panel, set `ADMIN_ORIGIN` to its exact HTTPS origin without
   a trailing slash. This restricts admin operations to that origin even when
   the public site is listed in `ALLOWED_ORIGINS`. Restart the API. Serve
   `/admin` with the SPA index and its assets behind your private ingress.
   Production builds with a cross-origin API use the panel's own origin
   for `/room/stage/admin` and `/room/stage/account/{request,verify,logout}`.
   Forward these POSTs, cookies and Origin header to the stage API. Block
   the panel and admin API on public ingress and strip `X-Sozvon-Admin` there.
   An Origin check alone cannot restrict network access. Without
   `ADMIN_ORIGIN`, the panel uses the standard allowed origins.
4. Open `/admin` and sign in. The logo returns to the admin overview.
   The language toggle affects the panel only.

Removing an address from the list and restarting the server revokes its
admin permissions. An empty list disables the endpoint. Every admin request
checks the current session, allowed origin, administrator email and a custom
JSON request header. Responses are private and non-cacheable. An ingress
access policy can further limit the panel and its API.

**Users** lists existing Trial, Pro and Studio subscriptions, including expired
ones. Guests and email logins that have never activated a plan are absent.
Search and paging happen on the server. An administrator can issue a plan,
change its expiry, add minutes and questions, end sessions or block Pro access.
Changing a plan resets allowances without taking a payment. Blocking leaves
ordinary guest access intact. The UI shows unused allowances for the period,
even on expired plans.

Editing a login address is limited to subscriptions without owned or saved
meetings. This prevents transferring access to someone else's content.
The API protects administrator accounts from login and deletion changes.
Permanent account deletion requires confirmation, no recordings or ongoing
work, and no active guests. It removes the subscription, owned rooms and their
discussion. A later sign-in creates a fresh account.

**Storage** exposes counts and a retry for the [eight-hour cleanup](sozvon-pro.md#eight-hour-download-window).
Profile cleanup removes finished media and AI outputs, including private
answers. Recording and processing continue for other takes. The admin API
offers no clip, meeting, transcript, file, impersonation or download operation.
The recording directory and SQLite database belong together. Preserve the
hidden `.sozvon-volume` marker with the media when moving them. A missing or
changed volume stops file cleanup and keeps the metadata for retry. Check
the mounted volume before upgrading an existing deployment.

## Connect an existing Prometheus

1. Set `METRICS_PORT=9486` on the API. The separate HTTP listener defaults
   to `METRICS_BIND=127.0.0.1` and serves only `GET /metrics`.
   Restart the API and check it locally with
   `curl --fail http://127.0.0.1:9486/metrics`.
2. Merge the job from [examples/prometheus.yml](examples/prometheus.yml)
   into the current `scrape_configs`. Choose a unique job name for each
   installation. Check the combined config with `promtool check config`
   and reload Prometheus. Confirm `up{job="sozvon"}` is 1.
3. For a separate host or container, use a reachable private bind address
   and target. A non-loopback listener requires `METRICS_TOKEN` of at least
   32 characters. Use a random secret, the matching Prometheus
   [authorization file](https://prometheus.io/docs/prometheus/latest/configuration/configuration/#scrape_config)
   and a protected network or TLS proxy. Keep the port off public ingress.
   The exporter itself speaks HTTP. Restrict its network access to collectors.
4. To display history, configure `PROMETHEUS_URL` on the API with the base
   address reachable from the API process, for example
   `http://127.0.0.1:9090`. Set `PROMETHEUS_JOB` to the scrape job name
   (default `sozvon`). Optional `PROMETHEUS_TOKEN` is a separate read-only
   bearer credential. Use HTTPS for remote reads. The server calls
   [query_range](https://prometheus.io/docs/prometheus/latest/querying/api/#range-queries)
   with fixed queries and returns numeric series only.
5. For host CPU, memory, root filesystem and network charts, set
   `PROMETHEUS_NODE_INSTANCE` to the already scraped node_exporter
   `instance` label and `PROMETHEUS_NODE_JOB` to its job (default `node`).
   Without node_exporter the panel still shows API latency and connections.
   Restart the API after changing the environment.

Use Grafana's existing Prometheus data source. Example queries for panels
are shown below. Replace the example job name to match your configuration.

```promql
sum by (format) (sozvon_rooms{job="sozvon"})
sum by (format) (sozvon_connections{job="sozvon"})
sum by (format) (increase(sozvon_calls_total{job="sozvon"}[1d]))
sum(increase(sozvon_participant_seconds_total{job="sozvon"}[1d])) / 3600
histogram_quantile(0.95, sum by (le) (rate(sozvon_request_duration_seconds_bucket{job="sozvon"}[5m])))
sum(rate(sozvon_requests_total{job="sozvon",code="5xx"}[5m]))
sum by (state) (sozvon_recordings{job="sozvon"})
sum(increase(sozvon_recordings_deleted_total{job="sozvon"}[24h]))
sum(increase(sozvon_ai_minutes_total{job="sozvon"}[24h]))
sum(increase(sozvon_ai_answers_total{job="sozvon"}[24h]))
```

## Interpretation and limits

- The exporter samples connections every ten seconds. The overview checks
  for those samples every ten seconds. Refresh requests a new live sample
  and bypasses cached history without changing filters. Prometheus history
  still reflects the latest scrape. Host load includes all services on the host.
- Live rooms (`sozvon_occupied_rooms`) include a single connection.
  Calls (`sozvon_rooms`) require at least two. A drop below two followed by a
  return counts as a new call. Short calls can be missed. Participant time
  uses the interval between occupied samples. These are estimates for
  capacity planning. Pro quotas use the existing billing counters.
- Formats are ordinary LiveKit rooms, P2P signaling rooms and Pro rooms.
  Network traffic between P2P clients is invisible to the server. Connection
  counts can include lobby or service connections. A failed SFU sample sets
  `sozvon_sfu_sample_ok` to zero. Application metrics contain no user,
  room, invitation, address, prompt or request path labels.
- Use one collector target for each independent SFU and signaling deployment.
  Multiple API replicas watching the same SFU would count its rooms repeatedly.
  When signaling and the recording database run in separate processes on
  one host, scrape both under the same job with distinct instance labels.
  Set `METRICS_CALLS_PORT` only on the recording process. Point it to the
  signaling exporter's loopback port or a loopback proxy to its `GET /calls`
  endpoint. This returns current numeric totals for the panel. Keep that
  listener on 127.0.0.1 and proxy only `/metrics` to the collector. The
  recording process skips its own SFU and P2P counters in this setup.
- History uses complete UTC days for the 7 and 30 day views. Set retention
  in your existing Prometheus accordingly. Counter increases may be fractional
  due to extrapolation. The API caches a bounded set of aggregate queries
  in memory. There is no second time-series database or event history.
  With no history configured, current information remains available.
- Read [the data flow and privacy boundaries](architecture.md#what-identifies-a-participant).
  Keep raw access logs, request bodies and identifying labels out of the
  monitoring pipeline, including at the ingress and media server.
