# Trusted `web_fetch` destinations

By default, `web_fetch` asks for approval with the full URL before resolving an unlisted hostname. Approval applies only to that request, not future calls. Every redirect is checked again. One-shot (`-p`) runs cannot prompt and only fetch trusted destinations.

To allow a development server or documentation site, merge this example into your **user** configuration (`~/.bitcode/config.json`, or `$BITCODE_HOME/config.json`):

```json
{
  "webFetch": {
    "trusted": ["http://localhost:3000", "https://docs.example.org"]
  }
}
```

Prefer an exact origin. `localhost:3000` allows HTTP and HTTPS on port 3000; a bare hostname allows only the default port for each scheme. Trust covers all paths and queries. Wildcards, credentials and path-specific entries are not supported. Remove entries you no longer need.

Private and loopback destinations require explicit trust even if you approve a prompt. In `localOnly` mode, every resolved address must also be loopback. Cloud metadata endpoints remain blocked regardless of trust.
