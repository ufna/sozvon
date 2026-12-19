# sozvon client

Run development and checks from the root as described in [README](../../README.md).
This package uses React, MobX, LiveKit and Vite. The fixed identity is `sozvon`
with the Duet bird mark across all hostnames and browser preferences.

In a focused call, drag the bottom edge of the participant strip or the inner
edge of the chat to resize them. The browser remembers both sizes. Arrow keys,
Home and End adjust the focused divider. Double-click to restore its default.

`/design` previews home, lobby, call and mobile views locally.

The first stylesheet embeds the UI fonts. Icons use SVGs. After replacing the
Roboto Flex files in `public/static/fonts`, run `uv run scripts/prepare-ui-fonts.py`
here and commit the regenerated files in `src/assets/fonts`. Normal builds use
the committed files and require no Python tools.

Build from this directory with `npm run build`. Build-time variables:
`SERVER_URL`, `SERVER_WS_URL`, `DEV_MODE`, `ICE_SERVERS`, `VERSION`.
For production set HTTPS/WSS API addresses and `DEV_MODE=false` explicitly.
Docker build context is this package directory. Production rollout is managed
separately in private ops. Browser icons and link previews are generated with
`python3 scripts/generate-brand-assets.py` (rsvg-convert and Pillow required).
