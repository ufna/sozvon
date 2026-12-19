# Third-party notices

sozvon project code is licensed under [MIT](LICENSE). Dependencies and imported
assets retain their own licenses; the project license does not replace them.
Package locks identify exact JavaScript dependency versions. Their distributions
include the applicable license texts. This summary covers major runtime
components and is not a complete dependency inventory.

| Component | License | Where used |
| --- | --- | --- |
| React and React DOM | MIT | Browser UI. |
| MobX | MIT | Browser state. |
| LiveKit client and server SDKs | Apache-2.0 | Browser media and server token/API integration. |
| LiveKit track processors | Apache-2.0 | Browser media processing. |
| Express and ws | MIT | API and WebSocket signaling. |
| grammY | MIT | Optional Telegram bot. |
| Font Awesome Free | CC BY 4.0 icons; SIL OFL 1.1 fonts; MIT code | Bundled SVG icons. |

The SFU container builds upstream LiveKit, rather than vendoring its source here.
The single-image distribution also includes Caddy (Apache-2.0); its
[license](docs/licenses/caddy-LICENSE.txt), Go module notices and collected client
dependency license texts ship in `/usr/share/doc/sozvon/licenses/`.
Its upstream license and transitive dependency notices remain applicable to any
binary distribution. The SFU Go module manifests identify the dependency inputs.

## Fonts and brand lettering

The UI embeds local Roboto Flex subsets from `apps/client/src/assets/fonts/`.
The script `apps/client/scripts/prepare-ui-fonts.py` generates these files from
the originals in `apps/client/public/static/fonts/`, preserving variable weight.
The upstream [SIL OFL text](docs/licenses/roboto-flex-OFL.txt) is preserved here.
The Duet wordmark uses outlined Archivo lettering (weight 900, width 114).
The [Archivo OFL](docs/licenses/archivo-OFL.txt) is also distributed with the
[brand assets](apps/client/public/brand/v2/source/font-license.txt).
The older Noto lettering is covered by the [Noto OFL](docs/licenses/noto-OFL.txt).
The mark and outlined lockups are kept in the client brand directory.

## Documentation images

README screenshots are captures of the running local UI with synthetic
participants and messages. The app renders its own bird avatars.
The capture script blocks external requests. No external avatar artwork, participant
photos or live call recordings are used in these documentation captures.
The social image is rendered from the checked-in SVG source.
[Provenance and reproduction](docs/assets/README.md).

Redistributions must preserve the applicable dependency and asset notices. Check
new binary assets, fonts and transitive dependencies when preparing a release.
