# Changelog

## 2.2.0
- Welcome pop-up: choose the endpoint(s) to test. Tick one, or several (up to 6) from the presets or add your own domain / IPv4. The same picker opens from the new **Endpoints** button in the top bar.
- Ping: with several endpoints selected, every endpoint is pinged in parallel. The cards show the average ICMP latency, packet loss and TCP :443 time, with a table per endpoint and an "Average of N" row. The chart plots the average.
- HTTPS check: one row per endpoint plus an average row.
- Monitor: the selected endpoints are monitored together and overlaid on the chart (this replaces the "Also monitor" checkboxes). The comparison table has an "Average of N" row.
- Fixed: the comparison table in the Monitor failed when several endpoints were monitored.
- Fixed: activating a button or checkbox inside a pop-up with the keyboard (Space / Enter) closed the pop-up, because it was treated as a click outside.

## 2.1.0
- Speed test: when a test completes, the same "Save to history" pop-up as the monitor is offered (connection type, place, Wi-Fi name, network details, notes). Results are no longer saved silently.
- History: new badge column (Ping / Speed test) and a filter by test type. Speed tests show download, upload, latency, jitter and DNS. CSV export includes the test type and speed columns.
- Speed page: the speed history table now reads the saved speed tests from History and shows where they were run.
- Security audit ([SECURITY-AUDIT.md](SECURITY-AUDIT.md)) and hardening: Content-Security-Policy and other security headers, `Sec-Fetch-Site` check (blocks cross-site GETs), Permissions-Policy, owner-only permissions on the `data/` files, 413 response for oversized request bodies, cap on concurrent API work, request timeouts, warning when `HOST` is not loopback, Docker image on Node 24, Node 22+ required. 11 new security tests (`npm test`).

## 2.0.0
- **Simple / Enhanced switch** in the top bar. Simple is a plain ping (plus Features and Changelog). Enhanced adds everything below. The choice is remembered.
- OpenAI and Anthropic endpoint presets.
- Ping: new HTTPS check (DNS, TCP connect, TLS handshake, server wait, time to first byte, HTTP status).
- Monitor: median, P95, P99 and jitter next to min / avg / max.
- Monitor chart: hover tooltip, window of 1 min / 5 min / 15 min / 1 hour, median trend line (checkbox, distinct colour, adjustable 5 to 60 samples), text summary for screen readers.
- Monitor: ping several endpoints at once and overlay them on the chart, with a comparison table.
- Monitor: optional sound and desktop notification on outage and on recovery.
- "Save to history" is now a pop-up (closes with Esc or a click outside).
- History: raw samples, median, P95, P99 and jitter are saved with each session. Search and filters, edit a session, per-session chart, compare up to 4 sessions, averages by connection type and place, CSV export, JSON import.
- Regions: sort by latency or name, best-region marker, "Retest failed" button.
- Speed test: DNS lookup time, and a saved history of results.
- Windows: ping parsing and flags added (not tested on a real Windows machine).
- `npm test` (Node built-in test runner), Dockerfile, front end split into `app.js`, `app.css`, `stats.js`.

## 1.0.0 - 2026-12-11
- Full-width two-column layout: tests on the left, graphics on the right.
- Top navigation: Ping, Monitor, Regions, Speed test, History, Features, Changelog.
- Endpoint selector: Kiro, AWS, Cloudflare, Google, or any custom domain / IPv4.
- History: save a monitor session with connection type, place, Wi-Fi / network details and free notes. Export as JSON.
- Regions: latency colours (green under 100 ms, orange up to 250 ms, red above).
- Monitor: option to show or hide the ping log console.
- Lightning favicon and logo, welcome pop-up, Features and Changelog pages.
- Footer with GitHub link and open-source legal notice (MIT).
- Ergonomics review: skip link, focus rings, ARIA labels and live regions, reduced-motion support, colours always paired with numbers, HTML escaping of user text.
- Security hardening: Host and Origin checks, strict host validation, size-limited request bodies.

## 0.4.0
- AWS regions tab with group filter (all, EU, US, Asia Pacific, other).
- Monitor: `-t` (until stopped) and `-n` count modes, Windows-style statistics summary on stop.
- Rolling 300-line log and 300-sample chart window so long runs never saturate.

## 0.3.0
- Continuous ping monitor that flags every timeout (ping out) with a live latency chart.
- Dark and light theme, hash-based navigation.

## 0.2.0
- Speed test tab: latency, jitter, download and upload.

## 0.1.0
- First version: ping to Kiro and AWS from localhost (ICMP and TCP :443), bound to 127.0.0.1.
