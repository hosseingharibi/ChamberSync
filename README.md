# ChamberSync

ChamberSync is a local-first companion for capturing, exporting, and reviewing portable OpenChamber/OpenCode configuration profiles. It runs as a loopback-only Next.js app, reads a narrow allowlist of configuration files, and stores profiles and backups in local JSON files. It is a standalone companion—not a native OpenChamber extension—and does not use an account or cloud service.

## Capabilities

- Create, edit, delete, and import multiple profiles; profile updates create local history snapshots.
- Capture allowlisted local changes on demand, calculate added/modified/deleted resource diffs, and show a pending-change count.
- Export/import versioned `.csync` ZIP archives with path/schema/size checks and raw-payload SHA-256 verification before sanitization. Archives are not signed or encrypted; see [Security](docs/SECURITY.md).
- Preview selected resources on the destination device, resolve conflicts with **Replace existing** or **Keep on device**, and explicitly confirm writes.
- Create profile backups and verified exact pre-apply transaction pre-images for planned writes; apply writes are atomic per file and report rollback failures.
- Keep API access on `127.0.0.1` and filter recognized credential fields/patterns.

## Quick start

Requirements: Node.js 22 or newer and pnpm 10.15.0 (pinned in `package.json`). From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://127.0.0.1:3000>. For production, run `pnpm build` then `pnpm start`. Development and production scripts bind to loopback; do not expose the service through a LAN or public reverse proxy.

## Development commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start Next.js development server on loopback. |
| `pnpm build` | Create the production build. |
| `pnpm start` | Run the production build on loopback. |
| `pnpm test` | Run Vitest. |
| `pnpm typecheck` | Run strict TypeScript checking. |
| `pnpm lint` | Run ESLint. |
| `pnpm audit` | Ask pnpm to check the dependency graph against known advisories (pnpm command, not a package script). |

## Architecture at a glance

The React dashboard calls same-origin Next.js route handlers. Those handlers use a typed profile engine, an allowlisted OpenChamber/OpenCode filesystem adapter, a local JSON `ProfileStore`, an in-memory ZIP codec, and a restore planner. Import stores a profile only; it never applies configuration automatically. See [Architecture](docs/ARCHITECTURE.md).

## Documentation

- [User guide](docs/USER_GUIDE.md)
- [Installation and development](docs/INSTALLATION.md)
- [Multi-device transfer guide](docs/MULTI_DEVICE_GUIDE.md)
- [OpenChamber/OpenCode data mapping](docs/DATA_MAPPING.md)
- [Feature support matrix](docs/FEATURE_SUPPORT.md)
- [Architecture and data flow](docs/ARCHITECTURE.md)
- [Compatibility notes](docs/COMPATIBILITY.md)
- [Security model and controls](docs/SECURITY.md)
- [Technical audit report](docs/TECHNICAL_AUDIT_REPORT.md)

## Important limits

Transfer is manual: the browser downloads/uploads `.csync` files and the user moves them between devices. There is no cloud/device registry, background sync, profile merge, automatic update service, or built-in update channel. Chat/session migration, credential entry/keychain integration, and plugin installation are not implemented. Provider credentials and recognized secret fields are excluded; review every archive before sharing. See the support matrix for details.
