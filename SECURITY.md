# Security Policy

## Supported versions
Only the latest release receives fixes.

## Reporting a vulnerability
Please report vulnerabilities privately through
[GitHub Security Advisories](https://github.com/DMBerlin/foundryvtt-module--lorekeeper/security/advisories/new)
rather than in a public issue.

## Known limitation
Hidden codex content is hidden from the interface, not encrypted. Foundry sends every journal
entry and page to every connected client, so players with console access can read it. See
"Visibility is not secrecy" in the [README](README.md#visibility-is-not-secrecy). Reports
about this behavior alone are not treated as vulnerabilities.
