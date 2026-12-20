#!/usr/bin/env bash
# Linux pilot. Reuse local development credentials and keep all state under .local.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in node docker ffmpeg ffprobe setfacl; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
if [[ ! -f apps/server/.env || ! -f .local/livekit.yaml ]]; then
  node scripts/setup-local.mjs
fi
root="$PWD/.local/pro"
mkdir -p -m 700 "$root" "$root/recordings"
# The Egress container uses uid 1001. Its bind mount only exposes the recording directory.
setfacl -m "u:1001:rwx,d:u:$(id -u):rwx" "$root/recordings"
node --input-type=module - "$root" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
process.loadEnvFile("apps/server/.env");
const { LIVE_KEY, LIVE_SECRET } = process.env;
if (!LIVE_KEY || !LIVE_SECRET) throw new Error("Missing local LiveKit credentials");
const root = process.argv[2];
const config = readFileSync(".local/livekit.yaml", "utf8").replace(/^  node_ip: 127\.0\.0\.1\s*$/m, "");
if (/^redis:/m.test(config)) throw new Error("Use the standard setup-local config for this isolated pilot");
writeFileSync(root + "/livekit.yaml", config + "\nredis:\n  address: 127.0.0.1:16970\n", { mode: 0o644 });
writeFileSync(root + "/egress.yaml", JSON.stringify({
  api_key: LIVE_KEY, api_secret: LIVE_SECRET, ws_url: "ws://127.0.0.1:7880", insecure: true,
  redis: { address: "127.0.0.1:16970" },
}), { mode: 0o644 });
JS
image="${PRO_SFU_IMAGE:-}"
if [[ -z "$image" ]]; then
  image=sozvon-pro-local-sfu
  docker build -q -f apps/server/Dockerfile.livekit -t "$image" apps/server
fi
prefix="sozvon-pro-$$"
containers=()
children=()
cleanup() {
  for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
  for id in "${containers[@]}"; do docker stop --time 5 "$id" >/dev/null 2>&1 || true; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM
function start_service() {
  local name="$1" id
  shift
  id=$(docker run --name "$prefix-$name" --rm --network host -d "$@")
  containers=("$id" "${containers[@]}")
}
if node --env-file=apps/server/.env -e 'process.exit(process.env.STAGE_RESEND_API_KEY || process.env.STAGE_SMTP_URL ? 1 : 0)'; then
  start_service mail axllent/mailpit@sha256:6abc8e633df15eaf785cfcf38bae48e66f64beecdc03121e249d0f9ec15f0707 --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025
  export STAGE_SMTP_URL=smtp://127.0.0.1:1025 STAGE_MAIL_FROM=hello@sozvon.test STAGE_MAILPIT=true
fi
export STAGE_TEMPLATE_URL=http://127.0.0.1:4000/recorder.html
start_service redis redis:7-alpine redis-server --bind 127.0.0.1 --port 16970 --save ""
start_service sfu --entrypoint /usr/local/bin/livekit-server -v "$root/livekit.yaml:/config.yaml:ro" "$image" --config /config.yaml
start_service egress -v "$root/recordings:$root/recordings" -v "$root/egress.yaml:/egress.yaml:ro" -e EGRESS_CONFIG_FILE=/egress.yaml livekit/egress@sha256:ac244a40268ce1dd1510fbff6eb529609ec68aceff1602343f79be8ca08c355b
for id in "${containers[@]}"; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$id")" == true ]] || { echo "Check local ports and Docker" >&2; exit 1; }
done
(cd apps/server && export STAGE_DEMO_BILLING=true STAGE_DB="$root/stage.sqlite" STAGE_RECORDINGS="$root/recordings" BIND_ADDRESS=127.0.0.1 DEV_MODE=true PORT=4001 && exec node bin/www.js) &
children+=("$!")
unset ROUTIM_API_KEY STAGE_ACCESS_CODE STAGE_RESEND_API_KEY STAGE_SMTP_URL STAGE_MAIL_FROM
(cd apps/client && export STAGE_ENABLED=true SERVER_URL=http://127.0.0.1:4001/ SERVER_WS_URL=ws://127.0.0.1:4001/ && exec node node_modules/vite/bin/vite.js --host 127.0.0.1) &
children+=("$!")
wait -n "${children[@]}"
