# Compatibility and limitations

## Implemented in this version

- Create, rename, duplicate, delete, import, export, validate, and snapshot profiles.
- Discover verified personal OpenCode/OpenChamber files from the configured directories.
- Package textual and selected binary resources in a portable `.csync` ZIP archive with SHA-256 checks.
- Exclude obvious credentials and machine-only settings at discovery and re-sanitize untrusted archives before storing.
- Capture local changes and classify added, modified, and deleted resources.
- Preview restore outcomes; select supported resource sections; resolve each target-file conflict by keeping the current file or explicitly replacing it.
- Apply supported settings/configuration, agents, commands, skills, and theme resources. Existing provider credentials and local-only keys in JSON are preserved during merge. No files are silently deleted.
- Create profile snapshots and verified local profile backups; create a pre-restore backup and attempt rollback on failed writes.
- Record the current device with a random app-generated ID (no hardware identifier) and show source-device metadata on profiles.
- Responsive local UI, API error/empty states, and manual archive transfer.

## OpenChamber-specific support

| Area | Status | Detail |
| --- | --- | --- |
| OpenCode configuration | Supported as file resources | `opencode.json` and `config.json` are treated as whole configuration files. Selective MCP/provider/model-level merge is not exposed as an independent operation. |
| MCP servers | Configuration included with risk consent | Local/remote definitions are retained except secret env/header maps. Applying a profile containing local command-backed servers requires a separate explicit warning acknowledgement because OpenChamber/OpenCode may run the command later. ChamberSync does not test, start, or install MCP processes. Missing MCP software must be installed by the user. |
| Providers/models | Configuration included | IDs, endpoint and model metadata can be in OpenCode JSON config. Provider sign-in state is excluded. |
| Credential prompts/keychain | Not implemented | No API-key field is collected or saved. No macOS Keychain, Windows Credential Manager, or Linux Secret Service adapter is currently shipped. Credentials must be configured through OpenChamber/OpenCode on the target device. |
| Skills | Supported for discovered personal trees | Full directory hierarchy and supported file assets are packaged. Symlinks, hidden files, unreadable files, oversized files, and credential-looking paths are skipped. |
| Agents/custom instructions | Supported as Markdown file resources | Copied from the personal OpenCode configuration folder, not project-local instructions. |
| Commands/workflows | Supported as personal command files | Imported as data; ChamberSync does not run workflows or scripts. |
| Themes | Partial | Custom JSON theme files and PNG/JPEG/WebP/GIF/SVG image and font assets are copied. `.octheme` package import, remote server theme state, and every OpenChamber theme format are not implemented. |
| Chat/session migration | Not implemented | OpenChamber docs describe chat folders but do not provide a stable cross-version migration contract for all message/tool-result/attachment state. Copying those folders or Electron IndexedDB would not prove relational integrity; the adapter deliberately avoids both. |
| Plugins/extensions | Not installed or synchronized | Extensions have explicit runtime permissions and plugin sources can be executable. ChamberSync does not blindly copy executable binaries or install from package managers. |
| Project-local config | Not discovered | Repository `.opencode`/`.openchamber` files may be scoped to a project or trigger actions; the personal companion does not scan them. |
| Application updater | Not implemented | No ChamberSync release channel or signed artifact manifest exists yet. The app does not claim to download/install updates. |
| Cross-device transport | Manual archive transfer only | No external server, WebDAV, Git provider, or network sync provider is configured. Local changes can be captured; user moves the portable archive. |
| Device registry | Local/source metadata only | The local device and profile origin are recorded. ChamberSync has no remote account/registry, so another device appears only after its imported profile metadata is present. |
| Version migration | Schema v1 validation and profile history | Profiles with unknown schema versions are rejected. A migration framework is not claimed until a second profile schema exists. |

## File and archive limits

- `.csync` archive: 64 MiB maximum.
- Expanded ZIP entries: 128 MiB total maximum; 10,000 entries; 32 MiB per file; 4 MiB manifest.
- Live discovery aggregate resource input: 48 MiB maximum, with 32 MiB per resource.
- ZIP64, encrypted entries, unsupported compression methods, duplicate paths, and unsafe names are rejected.
- The upload body and actual decompressed stream are bounded while being read; the importer does not trust ZIP directory sizes as the only expansion limit.
- JSONC files are not parsed or discovered in this version; only verified JSON files are processed as JSON configuration.

## Platform notes

The local UI can run on Windows, macOS, and Linux when Node/pnpm are installed. Default config discovery uses XDG-style configuration paths and can be overridden with environment variables. OpenChamber-version detection currently reads the Debian package database on Linux or `OPENCHAMBER_VERSION`; elsewhere it may say “Not detected.” POSIX data files are created with restrictive modes; equivalent Windows ACL enforcement is not separately implemented.

The app binds to `127.0.0.1` and has no account or auth gate. Do not expose the server to a LAN or public internet. Archives are checksummed, not encrypted or signed.
