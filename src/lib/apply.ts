import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { collectOpenChamberResources, createProfileFromResources, defaultDevice, type OpenChamberPaths } from "@/lib/openchamber";
import { bytesForResource, isAllowedPortableResourcePath, isSafeRelativePath, resourceIdentity, validateProfile, type ProfileDocument, type ProfileResource, type ProfileSection } from "@/lib/profile";
import type { ProfileStore } from "@/lib/storage";

export type ApplyDecision = "replace" | "keep";
export interface ApplyOptions {
  sections: ProfileSection[];
  decisions?: Record<string, ApplyDecision>;
  allowExecutableConfiguration?: boolean;
}

export interface ApplyPreviewItem {
  id: string;
  section: ProfileSection;
  path: string;
  status: "added" | "conflict" | "unchanged" | "unsupported";
}

export interface ApplyPreview {
  items: ApplyPreviewItem[];
  conflicts: ApplyPreviewItem[];
  unsupported: ApplyPreviewItem[];
  risks: Array<{ resourceId: string; kind: "local-command" | "plugin"; description: string }>;
}

interface PlannedFile {
  resource: ProfileResource;
  path: string;
  bytes: Uint8Array;
  previous?: Uint8Array;
  previousMode: number;
  decision?: ApplyDecision;
}

interface DestinationSnapshot {
  bytes: Uint8Array;
  mode: number;
}

export interface ApplyFileOperations {
  writeAtomically(path: string, bytes: Uint8Array, mode: number): Promise<void>;
  remove(path: string): Promise<void>;
}

const applyLocks = new Map<string, Promise<void>>();

async function withApplyLock<T>(paths: OpenChamberPaths, operation: () => Promise<T>): Promise<T> {
  const lockKey = `${resolve(paths.openCode)}\0${resolve(paths.openChamber)}`;
  const previous = applyLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolveLock) => { release = resolveLock; });
  applyLocks.set(lockKey, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (applyLocks.get(lockKey) === current) applyLocks.delete(lockKey);
  }
}

function destinationFor(resource: ProfileResource, paths: OpenChamberPaths): string | null {
  const safe = (root: string, prefix: string, directory: string): string | null => {
    if (!resource.path.startsWith(prefix)) return null;
    const rest = resource.path.slice(prefix.length);
    if (!isSafeRelativePath(rest) || !isAllowedPortableResourcePath(resource.path)) return null;
    const target = resolve(root, directory, rest);
    return target.startsWith(`${resolve(root)}${sep}`) ? target : null;
  };
  if (resource.section === "configuration") {
    if (!["opencode/opencode.json", "opencode/config.json", "opencode/AGENTS.md"].includes(resource.path)) return null;
    return resolve(paths.openCode, resource.path.slice("opencode/".length));
  }
  if (resource.section === "agents") return safe(paths.openCode, "opencode/agents/", "agents");
  if (resource.section === "skills") return safe(paths.openCode, "opencode/skills/", "skills");
  if (resource.section === "commands") return safe(paths.openCode, "opencode/commands/", "commands");
  if (resource.section === "settings") {
    if (!["openchamber/settings.json", "openchamber/preferences.json", "openchamber/routing.json"].includes(resource.path)) return null;
    return resolve(paths.openChamber, resource.path.slice("openchamber/".length));
  }
  if (resource.section === "themes") return safe(paths.openChamber, "openchamber/themes/", "themes");
  return null;
}

function configurationRisks(profile: ProfileDocument, selected: Set<ProfileSection>): ApplyPreview["risks"] {
  const risks: ApplyPreview["risks"] = [];
  if (!selected.has("configuration")) return risks;
  for (const resource of profile.resources) {
    if (resource.section !== "configuration" || !resource.path.endsWith(".json")) continue;
    let value: unknown;
    try { value = JSON.parse(resource.content); } catch { continue; }
    const scan = (node: unknown): void => {
      if (Array.isArray(node)) { for (const child of node) scan(child); return; }
      if (!node || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      const kind = typeof record.type === "string" ? record.type.toLowerCase() : "";
      if (kind !== "remote" && (typeof record.command === "string" || (Array.isArray(record.command) && record.command.length > 0))) {
        risks.push({ resourceId: resourceIdentity(resource), kind: "local-command", description: "This configuration contains a command-backed service that OpenChamber/OpenCode may start." });
      }
      for (const [key, child] of Object.entries(record)) {
        if (/^plugins?$/i.test(key) && ((Array.isArray(child) && child.length > 0) || (child && typeof child === "object" && Object.keys(child).length > 0))) {
          risks.push({ resourceId: resourceIdentity(resource), kind: "plugin", description: "This configuration references OpenCode plugins that may execute when OpenCode starts." });
        }
        scan(child);
      }
    };
    scan(value);
  }
  return risks.filter((risk, index) => risks.findIndex((candidate) => candidate.kind === risk.kind && candidate.resourceId === risk.resourceId) === index);
}

function preservePrivateConfiguration(current: unknown, imported: unknown): unknown {
  const privateKey = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth(?:entication|orization)?|credential|password|secret|private[_-]?key|cookie|header|^env$|lastdirectory|homedirectory|securityscopedbookmarks|desktopwindowstate|activeprojectid|permissionautoaccept)/i;
  if (!current || !imported || typeof current !== "object" || typeof imported !== "object" || Array.isArray(current) || Array.isArray(imported)) return imported;
  const output: Record<string, unknown> = { ...(imported as Record<string, unknown>) };
  for (const [key, value] of Object.entries(current as Record<string, unknown>)) {
    if (privateKey.test(key) && !(key in output)) output[key] = value;
    else if (key in output) output[key] = preservePrivateConfiguration(value, output[key]);
  }
  return output;
}

async function inspectDestination(root: string, target: string, createDirectories: boolean): Promise<DestinationSnapshot | undefined> {
  const absoluteRoot = resolve(root);
  let rootInfo;
  try {
    rootInfo = await lstat(absoluteRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (!createDirectories) return undefined;
    await mkdir(absoluteRoot, { recursive: true, mode: 0o700 });
    rootInfo = await lstat(absoluteRoot);
  }
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("OpenChamber configuration root must be a real directory.");
  const relativePath = relative(absoluteRoot, target);
  if (!relativePath || relativePath.startsWith("..") || isAbsolute(relativePath)) throw new Error("Refusing to write outside the configured integration root.");
  const segments = relativePath.split(sep);
  let current = absoluteRoot;
  for (const segment of segments.slice(0, -1)) {
    current = resolve(current, segment);
    try {
      const info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Refusing to traverse a symlink in OpenChamber configuration.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || !createDirectories) return undefined;
      await mkdir(current, { mode: 0o700 });
    }
  }
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Refusing to overwrite a non-file or symlink.");
    return { bytes: await readFile(target), mode: info.mode & 0o777 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function desiredBytes(resource: ProfileResource, existing: Uint8Array | undefined): Promise<Uint8Array> {
  const desired = bytesForResource(resource);
  if (!existing || extname(resource.path).toLowerCase() !== ".json") return desired;
  try {
    const currentJson: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(existing));
    const importedJson: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(desired));
    return new TextEncoder().encode(`${JSON.stringify(preservePrivateConfiguration(currentJson, importedJson), null, 2)}\n`);
  } catch {
    throw new Error(`Refusing to restore invalid JSON configuration: ${resource.path}`);
  }
}

export async function previewProfileApply(profile: ProfileDocument, paths: OpenChamberPaths): Promise<ApplyPreview> {
  const items: ApplyPreviewItem[] = [];
  for (const resource of profile.resources) {
    const target = destinationFor(resource, paths);
    const item: ApplyPreviewItem = { id: resourceIdentity(resource), section: resource.section, path: resource.path, status: "unsupported" };
    if (!target) { items.push(item); continue; }
    const root = resource.path.startsWith("opencode/") ? paths.openCode : paths.openChamber;
    const existing = await inspectDestination(root, target, false);
    const desired = await desiredBytes(resource, existing?.bytes);
    if (!existing) item.status = "added";
    else if (Buffer.compare(Buffer.from(existing.bytes), Buffer.from(desired)) === 0) item.status = "unchanged";
    else item.status = "conflict";
    items.push(item);
  }
  return {
    items,
    conflicts: items.filter((item) => item.status === "conflict"),
    unsupported: items.filter((item) => item.status === "unsupported"),
    risks: configurationRisks(profile, new Set(profile.resources.map((resource) => resource.section))),
  };
}

async function writeAtomically(target: string, bytes: Uint8Array, mode: number): Promise<void> {
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { mode, flag: "wx" });
    await chmod(temporary, mode);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

const defaultFileOperations: ApplyFileOperations = {
  writeAtomically,
  remove: (path) => rm(path, { force: true }),
};

async function applyProfileLocked(
  profile: ProfileDocument,
  paths: OpenChamberPaths,
  store: ProfileStore,
  options: ApplyOptions,
  fileOperations: ApplyFileOperations = defaultFileOperations,
): Promise<{ applied: number; skipped: number; backupId?: string; transactionBackupId?: string }> {
  const validation = validateProfile(profile);
  if (!validation.valid) throw new Error(`Profile validation failed: ${validation.issues.join(" ")}`);
  const selected = new Set(options.sections);
  const preview = await previewProfileApply(profile, paths);
  const risks = configurationRisks(profile, selected);
  if (risks.length && options.allowExecutableConfiguration !== true) {
    throw new Error("This profile contains command-backed MCP services or plugin references. Review the source and explicitly allow executable configuration before continuing.");
  }
  const unsupportedSelected = preview.unsupported.filter((item) => selected.has(item.section));
  if (unsupportedSelected.length) throw new Error(`Selected profile resources cannot be safely restored: ${unsupportedSelected.map((item) => item.path).join(", ")}`);

  const plan: PlannedFile[] = [];
  let skipped = 0;
  for (const resource of profile.resources) {
    if (!selected.has(resource.section)) continue;
    const target = destinationFor(resource, paths);
    if (!target) continue;
    const root = resource.path.startsWith("opencode/") ? paths.openCode : paths.openChamber;
    const existing = await inspectDestination(root, target, false);
    const bytes = await desiredBytes(resource, existing?.bytes);
    if (existing && Buffer.compare(Buffer.from(existing.bytes), Buffer.from(bytes)) === 0) { skipped += 1; continue; }
    const decision = options.decisions?.[resourceIdentity(resource)];
    if (existing && decision !== "replace" && decision !== "keep") throw new Error(`Unresolved conflict for ${resource.path}. Choose replace or keep explicitly.`);
    if (decision === "keep") { skipped += 1; continue; }
    plan.push({ resource, path: target, bytes, previous: existing?.bytes, previousMode: existing?.mode ?? 0o600, decision });
  }

  if (!plan.length) return { applied: 0, skipped };
  const transactionBackup = await store.createApplyTransactionBackup(
    plan.map((file) => ({ path: file.path, bytes: file.previous })),
    "exact pre-restore file state",
  );
  const currentResources = await collectOpenChamberResources(paths);
  const device = await store.getDevice();
  const snapshot = createProfileFromResources(currentResources, defaultDevice(device.name, device.id), { name: "Before restore", description: "Automatic local backup before profile restoration." });
  const backup = await store.createBackupSnapshot(snapshot, "before profile restoration");
  const completed: PlannedFile[] = [];
  try {
    for (const file of plan) {
      const root = file.resource.path.startsWith("opencode/") ? paths.openCode : paths.openChamber;
      const current = await inspectDestination(root, file.path, true);
      if (Boolean(current) !== Boolean(file.previous) || (current && Buffer.compare(Buffer.from(current.bytes), Buffer.from(file.previous ?? [])) !== 0)) {
        throw new Error(`Configuration changed during restore preview: ${file.resource.path}`);
      }
      await fileOperations.writeAtomically(file.path, file.bytes, file.previousMode);
      completed.push(file);
    }
  } catch (error) {
    const rollbackFailures: string[] = [];
    for (const file of completed.reverse()) {
      try {
        if (file.previous) await fileOperations.writeAtomically(file.path, file.previous, file.previousMode);
        else await fileOperations.remove(file.path);
      } catch {
        rollbackFailures.push(file.resource.path);
      }
    }
    const rollbackDetail = rollbackFailures.length ? ` Rollback failed for: ${rollbackFailures.join(", ")}.` : " All completed file changes were rolled back.";
    throw new Error(`Profile restore failed: ${error instanceof Error ? error.message : "unknown error"}.${rollbackDetail} Backup ${backup.id} is available; exact transaction backup ${transactionBackup.id} was also verified.`);
  }
  return { applied: plan.length, skipped, backupId: backup.id, transactionBackupId: transactionBackup.id };
}

export async function applyProfile(
  profile: ProfileDocument,
  paths: OpenChamberPaths,
  store: ProfileStore,
  options: ApplyOptions,
  fileOperations: ApplyFileOperations = defaultFileOperations,
): Promise<{ applied: number; skipped: number; backupId?: string; transactionBackupId?: string }> {
  return withApplyLock(paths, () => applyProfileLocked(profile, paths, store, options, fileOperations));
}
