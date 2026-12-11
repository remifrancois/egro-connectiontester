# Connection Tester

A small local web app that tests your internet connection from your own machine to Kiro, AWS, Cloudflare, Google, or any host you choose.

- **Ping**: ICMP echo plus a TCP :443 check, with latency colours.
- **Monitor**: continuous ping like `ping -t` (or `-n` count). Flags every timeout, shows a live chart, keeps a rolling 5-minute backlog.
- **Regions**: latency to 31 AWS regions, filterable (all, Europe, US, Asia Pacific), green under 100 ms, orange up to 250 ms, red above.
- **Speed test**: latency, jitter, download and upload.
- **History**: save a session with connection type (Wi-Fi, wired, mobile, shared), place (office, home, outside, free hotspot, hotel, train, airplane), network details and free notes. Export as JSON.
- **Endpoint selector**: Kiro, AWS, Cloudflare, Google presets, or a custom domain / IPv4.
- Dark / light mode, welcome pop-up, Features and Changelog pages.

Built with **Kiro v3**.

## Requirements

- Node.js 18 or later (no npm dependencies).
- macOS is the primary platform (network details use `route`, `networksetup`, `system_profiler`). Linux works for ping, regions and speed test; network details are macOS only. Windows is not supported.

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

## Build stack

- Kiro v3 (AI-assisted development)
- Node.js, built-in `http`, `net`, `dns`, `child_process`, `fetch` only
- Plain HTML, CSS and JavaScript front end, canvas chart, no framework, no build step

## Security

- Listens on `127.0.0.1` only. Do not set `HOST=0.0.0.0`: the app has no login and can run pings and TCP connects on behalf of whoever reaches it.
- Rejects requests whose `Host` header is not `127.0.0.1:PORT` or `localhost:PORT` (DNS rebinding), and cross-site `POST` / `DELETE` (`Origin` check).
- Hosts are validated (hostname or IPv4 only) and passed to `ping` without a shell.
- History is stored in `data/history.json` on your machine (it can contain your IP, Wi-Fi details and notes). It is git-ignored. Do not commit it.

## Ergonomics and accessibility review

The UI was reviewed for ergonomics: skip link, keyboard navigation, visible focus, ARIA labels and live regions for status changes, colours always shown with a number (not colour alone), reduced-motion support, responsive layout (two columns collapse on narrow screens), and HTML escaping of all user-provided text. This is a self-review, not a formal certification.

## Privacy notes

- macOS hides the Wi-Fi name (SSID) from apps, so type it in the History form if you want it saved.
- The speed test sends and receives data to and from Cloudflare's public speed endpoint (`speed.cloudflare.com`).
- No analytics, no telemetry.

## Legal

Released under the [MIT License](LICENSE). Provided "as is", without warranty of any kind.

Use this tool only against hosts you are allowed to test. AWS, Kiro, Cloudflare and Google are trademarks of their respective owners. This project is independent and is not affiliated with, endorsed by, or sponsored by them. The speed test is subject to Cloudflare's terms of use.

## Repository

<https://github.com/remifrancois/egro-connectiontester>
