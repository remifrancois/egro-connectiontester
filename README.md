# Connection Tester

A small local web app that tests your internet connection from your own machine to Kiro, AWS, Anthropic, OpenAI, Cloudflare, Google, or any host you choose.

The **Simple / Enhanced** switch in the top bar chooses between a plain ping and the full tool. The choice is remembered.

**Simple**
- **Ping**: ICMP echo plus a TCP :443 check, with latency colours. Select several endpoints (up to 6) to ping them together and get each result plus the **average**.

**Enhanced** (adds)
- **HTTPS check**: DNS, TCP, TLS handshake, server wait and time to first byte of a real HTTPS request, per selected endpoint with an average.
- **Monitor**: continuous ping like `ping -t` (or `-n` count). Flags every timeout. Median, P95, P99 and jitter. Chart with hover tooltip, 1 min to 1 hour window and a median trend line. Monitors all selected endpoints together, overlaid on the chart, with an average row. Optional sound and desktop notification on outage.
- **Regions**: latency to 31 AWS regions, filterable and sortable, best-region marker, retest failed only.
- **Speed test**: latency, jitter, DNS lookup, download and upload. When a test finishes you can save it to History (connection type, place, notes), as you can for a monitor run.
- **History**: saved monitor runs (with raw samples) and speed tests, each tagged with a **Ping** or **Speed test** badge, connection type, place, network details and notes. Search, filter by test type, connection and place, edit, per-session chart, compare up to 4 sessions, averages by connection type and place. Export JSON or CSV, import JSON.

**Both**
- **Endpoint selector**: Kiro, AWS, OpenAI, Anthropic, Cloudflare, Google presets, or custom domains / IPv4. Pick them in the welcome pop-up or with the **Endpoints** button in the top bar; one endpoint or up to 6.
- Dark / light mode, welcome pop-up, Features and Changelog pages.

Built with **Kiro v3**.

## Requirements

- Node.js 22 or later (no npm dependencies). Older releases are end-of-life.
- macOS is the primary platform (network details use `route`, `networksetup`, `system_profiler`). Linux works for ping, regions and speed test; network details are macOS only. Windows: ping output parsing and flags are implemented but not tested on a real Windows machine; network details are not collected.

## Run

```bash
git clone https://github.com/remifrancois/egro-connectiontester.git
cd egro-connectiontester
npm start
```

Open <http://127.0.0.1:3000>.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `HOST` | `127.0.0.1` | Bind address. Keep it on loopback (see Security). |

Tests: `npm test` runs the unit tests and the security integration tests (Node built-in test runner, no dependencies). The security tests start the server on port 3187 with a temporary data folder.

### Docker

```bash
docker build -t connection-tester .
docker run --rm --cap-add NET_RAW -p 127.0.0.1:3000:3000 -v ct-data:/app/data connection-tester
```

Always publish on `127.0.0.1` as shown. The server listens on `0.0.0.0` inside the container so the published port reaches it, and the app has no login. Open <http://127.0.0.1:3000>. The Docker image has no macOS network details.

## Project layout

| Path | Purpose |
| --- | --- |
| `server.js` | HTTP server, ping / HTTPS / DNS probes, regions, speed test, history API |
| `public/index.html`, `app.css`, `app.js` | The UI |
| `public/stats.js` | Median, percentile and jitter helpers, shared by the browser and the tests |
| `public/mode.js` | Applies the saved Simple / Enhanced mode before first paint |
| `test/` | Unit tests and security integration tests |
| `data/` | Your saved history (created on first save, git-ignored) |
| `SECURITY-AUDIT.md` | Security audit report |

## Build stack

- Kiro v3 (AI-assisted development)
- Node.js, built-in `http`, `net`, `dns`, `child_process`, `fetch` only
- Plain HTML, CSS and JavaScript front end (`index.html`, `app.css`, `app.js`, `stats.js`, `mode.js`), canvas chart, no framework, no build step

## Security

- Listens on `127.0.0.1` only. Outside Docker, do not set `HOST=0.0.0.0`: the app has no login and can run pings and TCP connects on behalf of whoever reaches it.
- Rejects requests whose `Host` header is not `127.0.0.1:PORT` or `localhost:PORT` (DNS rebinding), cross-site `POST` / `PATCH` / `DELETE` (`Origin` check) and any request the browser labels cross-site or same-site (`Sec-Fetch-Site`).
- Strict Content-Security-Policy (no inline script, no third-party connections, no framing), `nosniff`, no referrer. Static files come from an exact allowlist.
- Data files are owner-only (`data/` is mode 700, files 600). Request bodies are size-limited and concurrent API work is capped.
- Full audit report: [SECURITY-AUDIT.md](SECURITY-AUDIT.md).
- Hosts are validated (hostname or IPv4 only) and passed to `ping` without a shell.
- History (monitor runs and speed tests) is stored in `data/history.json` on your machine. It can contain your IP, Wi-Fi details and notes. It is git-ignored. Do not commit it.

## Ergonomics and accessibility review

The UI was reviewed for ergonomics: skip link, keyboard navigation, visible focus, ARIA labels and live regions for status changes, colours always shown with a number (not colour alone), reduced-motion support, responsive layout (two columns collapse on narrow screens), and HTML escaping of all user-provided text. This is a self-review, not a formal certification.

## Privacy notes

- macOS hides the Wi-Fi name (SSID) from apps, so type it in the History form if you want it saved.
- The speed test sends and receives data to and from Cloudflare's public speed endpoint (`speed.cloudflare.com`).
- The HTTPS check and DNS test connect to the host you select. The browser notification and sound alerts stay local.
- No analytics, no telemetry.

## Legal

Released under the [MIT License](LICENSE). Provided "as is", without warranty of any kind.

Use this tool only against hosts you are allowed to test. AWS, Kiro, Anthropic, OpenAI, Cloudflare and Google are trademarks of their respective owners. This project is independent and is not affiliated with, endorsed by, or sponsored by them. The speed test is subject to Cloudflare's terms of use.

## Repository

<https://github.com/remifrancois/egro-connectiontester>
