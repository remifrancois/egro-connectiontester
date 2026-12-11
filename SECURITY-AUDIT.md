# Security audit

Version audited: 2.1.0 (December 2026). Scope: `server.js`, `public/*`, `Dockerfile`, repository contents and git history.
Method: manual code review, active probing of a running instance (curl and a headless Chrome driven over the DevTools protocol), and the automated tests in `test/security.test.js`.

## Threat model

Connection Tester is a single-user tool that runs on your own machine and listens on `127.0.0.1`. It has no login, because the only legitimate caller is the person at the keyboard. The realistic attackers are therefore:

1. A **web page in your browser** (any site you visit) trying to reach `http://127.0.0.1:3000`, by cross-site requests or DNS rebinding.
2. **Untrusted input** reaching the app: imported history files, host names typed by the user, values from the network.
3. **Another user or process on the same machine or network**, if the app is bound wider than loopback.

Out of scope: malware already running as your user (it can read `data/` regardless).

## Result

No critical or high findings. One low finding was fixed. Everything else was already controlled and is now covered by regression tests.

| # | Area | Finding | Severity | Status |
| --- | --- | --- | --- | --- |
| 1 | Cross-site requests | Cross-site `GET` requests (for example an `<img>` pointing at `/api/network`) were accepted. The response cannot be read by the other site, but it could trigger `system_profiler` / `ping` runs and probe timing. | Low | **Fixed**: any request with `Sec-Fetch-Site` other than `same-origin` or `none` gets 403. |
| 2 | Resource use | No limit on concurrent API work. Each ping, probe or speed request starts a process or socket. | Low | **Fixed**: at most 64 in flight, then 429. Server header and request timeouts set. |
| 3 | Network exposure | Setting `HOST=0.0.0.0` was silent. | Low | **Fixed**: a warning is printed when `HOST` is not loopback. The `Host`-header check still rejects other names. |
| 4 | Runtime | Docker image used Node 20 and `engines` allowed Node 18, both end-of-life. | Low | **Fixed**: image on `node:24-slim`, `engines` is `>=22`. |
| 5 | Browser hardening | No `Permissions-Policy`. | Info | **Fixed**. |
| 6 | Host probing | `ping`, TCP :443, HTTPS and DNS checks accept any hostname or IPv4, including private addresses (for example `169.254.169.254`). | Info | **Accepted**: that is the purpose of the tool, only the local user can trigger it (findings 1 and the `Host` / `Origin` checks), and only port 443 is contacted. |
| 7 | CSP | `style-src` allows `'unsafe-inline'` because the UI sets `style` attributes (bar widths, colours). | Info | **Accepted**: scripts are strict (`script-src 'self'`, no inline script or handlers), so this does not allow code execution. |
| 8 | Data at rest | `data/history.json` holds IP addresses, gateway, Wi-Fi name and notes in clear text. | Info | **Mitigated**: directory mode 700, file mode 600, git-ignored, never served over HTTP. Not encrypted. |

## Controls verified

**Network boundary**
- Binds to `127.0.0.1` by default. The only `0.0.0.0` in the repo is the Docker `ENV`, which is correct inside a container as long as the port is published on loopback (`-p 127.0.0.1:3000:3000`, documented in the README).
- Foreign `Host` headers (`evil.com`, other ports) get 403, which defeats DNS rebinding.
- `POST` / `PATCH` / `DELETE` with a foreign `Origin`, including `Origin: null`, get 403. A CORS preflight from another origin also gets 403, and no CORS headers are ever sent.
- Static files come from an exact allowlist. `/server.js`, `/package.json`, `/data/history.json`, `/public/app.js` and `../` or `%2e%2e` traversal all return 404.

**Injection**
- Host values accept only hostnames or IPv4 (`validHost`). `;id`, `$(id)`, backticks, newlines, spaces, `-c1`, IPv6 and paths are rejected with 400 on every route that takes a host. A host can never start with `-`, so it cannot be read as a `ping` option.
- Processes are started with `execFile` and an argument array. No shell, no `eval`, no dynamic code.
- Region names are checked with `Object.hasOwn`. `__proto__`, `constructor` and `toString` are rejected. Speed test sizes come from an allowlist.
- The hostname regular expression was fuzzed with 250-character adversarial strings (about 0.1 ms each). No ReDoS.
- History input is rebuilt field by field in `cleanEntry` with type checks, length caps and enum checks. A body containing `__proto__` does not pollute `Object.prototype`.

**Cross-site scripting**
- Every dynamic value written with `innerHTML` goes through `esc()` (all 23 lines using it were reviewed). Attributes are always double-quoted.
- Tested by importing a session whose notes, Wi-Fi name, interface, IP and gateway all contained `"><img onerror=…><svg onload=…>`. Nothing executed, no element was injected, and the Edit form showed the text literally.
- The CSP independently blocks inline scripts and handlers (tested: an injected `<script>` and an `onerror` image both failed), blocks connections to other sites (`fetch('https://example.com')` failed) and blocks framing.
- CSV export prefixes cells starting with `=`, `+`, `-`, `@` so a spreadsheet does not run them as formulas.

**Denial of service**
- Request bodies are capped (20 KB default, 300 KB for a session, 8 MB for import) and return 413.
- Rolling caps on in-memory samples (3,600) and stored sessions (500).

**Secrets and repository**
- No credentials, tokens or keys anywhere in the tree or in the full git history (searched all commits). The app has no secrets and makes no authenticated calls.
- `data/`, `*.log`, `.kiro/` and `node_modules/` are git-ignored and excluded from the Docker image.
- No third-party dependencies, so there is nothing to audit with `npm audit` and no supply-chain exposure.

**Privacy**
- No analytics or telemetry. The only outbound traffic is what you start: pings, probes, the AWS region checks and the Cloudflare speed endpoint.

## Residual risks and advice

- Do not expose the port beyond loopback. If you need access from another machine, use an SSH tunnel, not a wider bind. The app has no authentication.
- Anyone who can run code as your user can read `data/history.json`. If that matters, keep the project in an encrypted location.
- Docker: publish the port only as `-p 127.0.0.1:3000:3000`. `--cap-add NET_RAW` is needed for ICMP and is the only added capability.
- The repository is public. Review any history you import or paste into issues for IP addresses and Wi-Fi names first.

## Re-running the checks

```bash
npm test      # unit tests and 11 security integration tests (start a server on port 3187)
```
