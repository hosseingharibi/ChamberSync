import { lstat, readdir, readFile } from "node:fs/promises";
import { homedir, platform, arch } from "node:os";
import { extname, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import {
  MAX_PROFILE_RESOURCE_BYTES,
  containsLikelyCredential,
  hashContent,
  isAllowedPortableResourcePath,
  isSafeRelativePath,
  sanitizeConfiguration,
  sanitizeText,
  type ProfileDocument,
  type ProfileResource,
  type ProfileSection,
} from "@/lib/profile";

export interface OpenChamberPaths {
  openCode: string;
  openChamber: string;
}

export type CollectionStatus = "collected" | "skipped" | "unsupported" | "unreadable" | "excluded" | "failed";
export interface CollectionOutcome {
  path: string;
  status: CollectionStatus;
  reason?: string;
}
export interface CollectionReport {
  resources: ProfileResource[];
  outcomes: CollectionOutcome[];
  truncated: boolean;
}

const MAX_TOTAL_BYTES = 48 * 1024 * 1024;
const MAX_COLLECTION_FILES = 10_000;
const binaryExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".woff", ".woff2", ".ttf", ".otf"]);
const textExtensions = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".xml"]);

export function getOpenChamberPaths(env: Readonly<Record<string, string | undefined>> = process.env): OpenChamberPaths {
  const home = env.HOME || env.USERPROFILE || homedir();
  const configHome = env.XDG_CONFIG_HOME || join(home, ".config");
  return {
    openCode: resolve(/*turbopackIgnore: true*/ env.CHAMBERSYNC_OPENCODE_DIR || join(configHome, "opencode")),
    openChamber: resolve(/*turbopackIgnore: true*/ env.CHAMBERSYNC_OPENCHAMBER_DIR || env.OPENCHAMBER_DATA_DIR || join(configHome, "openchamber")),
  };
}

function sectionFor(sourcePath: string): ProfileSection {
  if (sourcePath.startsWith("opencode/skills/")) return "skills";
  if (sourcePath.startsWith("opencode/agents/")) return "agents";
  if (sourcePath.startsWith("opencode/commands/")) return "commands";
  if (sourcePath.startsWith("openchamber/themes/")) return "themes";
  if (sourcePath.startsWith("openchamber/")) return "settings";
  return "configuration";
}

function eligible(relativePath: string): boolean {
  if (!isAllowedPortableResourcePath(relativePath)) return false;
  const ext = extname(relativePath).toLowerCase();
  return textExtensions.has(ext) || binaryExtensions.has(ext);
}

async function hasSafePathComponents(root: string, relativePath: string, finalType: "file" | "directory"): Promise<boolean> {
  const normalized = relativePath.split(sep).join("/");
  if (!isSafeRelativePath(normalized)) return false;
  let current = resolve(root);
  try {
    const rootInfo = await lstat(current);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) return false;
  } catch {
    return false;
  }
  const parts = normalized.split("/");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) return false;
      const final = index === parts.length - 1;
      if (final ? (finalType === "file" ? !info.isFile() : !info.isDirectory()) : !info.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function sourceDirectories(paths: OpenChamberPaths): Array<{ root: string; archivePrefix: string; directories: string[]; files: string[] }> {
  return [
    {
      root: paths.openCode,
      archivePrefix: "opencode",
      directories: ["skills", "agents", "commands"],
      files: ["opencode.json", "config.json", "AGENTS.md"],
    },
    {
      root: paths.openChamber,
      archivePrefix: "openchamber",
      directories: ["themes"],
      files: ["settings.json", "preferences.json", "routing.json"],
    },
  ];
}

export async function collectOpenChamberResourcesWithReport(paths = getOpenChamberPaths()): Promise<CollectionReport> {
  const resources: ProfileResource[] = [];
  const outcomes: CollectionOutcome[] = [];
  let totalSize = 0;
  let collectionLimitReached = false;
  const report = (path: string, status: CollectionStatus, reason?: string): void => {
    if (outcomes.length >= MAX_COLLECTION_FILES) {
      collectionLimitReached = true;
      return;
    }
    outcomes.push({ path, status, ...(reason ? { reason } : {}) });
  };

  async function collectFile(root: string, prefix: string, relativePath: string): Promise<void> {
    if (collectionLimitReached) return;
    const archivePath = `${prefix}/${relativePath.split(sep).join("/")}`;
    if (!isSafeRelativePath(relativePath)) { report(archivePath, "excluded", "Unsafe path component."); return; }
    if (!eligible(relativePath)) {
      report(archivePath, isAllowedPortableResourcePath(relativePath) ? "unsupported" : "excluded", "File type or path is not included in portable profiles.");
      return;
    }
    const source = resolve(root, relativePath);
    const targetRoot = resolve(root);
    if (source !== targetRoot && !source.startsWith(`${targetRoot}${sep}`)) { report(archivePath, "excluded", "Resolved path escaped the configured root."); return; }
    let info;
    try { info = await lstat(source); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") { report(archivePath, "skipped", "Optional resource is not present."); return; }
      report(archivePath, "unreadable", "Could not inspect resource metadata.");
      return;
    }
    if (info.isSymbolicLink() || !info.isFile()) { report(archivePath, "excluded", "Only regular files are collected; links and special files are excluded."); return; }
    if (!await hasSafePathComponents(root, relativePath, "file")) { report(archivePath, "excluded", "Path contains a symlink or unsafe directory component."); return; }
    if (resources.length >= MAX_COLLECTION_FILES) {
      report(archivePath, "failed", "Collection reached the 10,000-file limit.");
      collectionLimitReached = true;
      return;
    }
    if (info.size > MAX_PROFILE_RESOURCE_BYTES || totalSize + info.size > MAX_TOTAL_BYTES) {
      report(archivePath, "failed", "Resource exceeds the 32 MiB per-file or 48 MiB collection limit.");
      return;
    }

    let bytes: Buffer;
    try { bytes = await readFile(source); } catch {
      report(archivePath, "unreadable", "Could not read resource bytes.");
      return;
    }
    const ext = extname(relativePath).toLowerCase();
    const isBinary = binaryExtensions.has(ext);
    let content: string;
    let encoding: ProfileResource["encoding"];
    if (isBinary) {
      if (containsLikelyCredential(bytes.toString("latin1"))) { report(archivePath, "excluded", "Credential-like content was excluded."); return; }
      content = bytes.toString("base64");
      encoding = "base64";
    } else {
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch {
        report(archivePath, "failed", "Text resource is not valid UTF-8.");
        return;
      }
      if (ext === ".json") {
        try {
          const parsed: unknown = JSON.parse(text);
          text = `${JSON.stringify(sanitizeConfiguration(parsed), null, 2)}\n`;
        } catch {
          report(archivePath, "failed", "JSON resource is malformed.");
          return;
        }
      } else {
        text = sanitizeText(text);
      }
      content = text;
      encoding = "utf8";
    }
    const outputBytes = encoding === "base64" ? Buffer.from(content, "base64") : Buffer.from(content, "utf8");
    if (outputBytes.byteLength > MAX_PROFILE_RESOURCE_BYTES || totalSize + outputBytes.byteLength > MAX_TOTAL_BYTES) {
      report(archivePath, "failed", "Sanitized resource exceeds the 32 MiB per-file or 48 MiB collection limit.");
      return;
    }
    totalSize += outputBytes.byteLength;
    resources.push({
      section: sectionFor(archivePath), path: archivePath, encoding, content,
      size: outputBytes.byteLength, sha256: hashContent(outputBytes),
    });
    report(archivePath, "collected");
  }

  async function walk(root: string, prefix: string, directory: string): Promise<void> {
    if (!await hasSafePathComponents(root, directory, "directory")) {
      try {
        const info = await lstat(join(root, directory));
        if (info.isSymbolicLink() || !info.isDirectory()) report(`${prefix}/${directory}`, "excluded", "Directory is linked or not a regular directory.");
        else report(`${prefix}/${directory}`, "unreadable", "Could not safely inspect the resource directory path.");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") report(`${prefix}/${directory}`, "unreadable", "Could not inspect the resource directory.");
      }
      return;
    }
    let entries;
    try { entries = await readdir(join(root, directory), { withFileTypes: true }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") report(`${prefix}/${directory}`, "unreadable", "Could not list resource directory.");
      return;
    }
    for (const entry of entries) {
      if (collectionLimitReached) return;
      const relativePath = join(directory, entry.name);
      const archivePath = `${prefix}/${relativePath.split(sep).join("/")}`;
      if (entry.name.startsWith(".")) { report(archivePath, "excluded", "Hidden paths are excluded."); continue; }
      if (entry.isSymbolicLink()) { report(archivePath, "excluded", "Symbolic links are excluded."); continue; }
      if (entry.isDirectory()) await walk(root, prefix, relativePath);
      else if (entry.isFile()) await collectFile(root, prefix, relativePath);
      else report(archivePath, "excluded", "Special filesystem entries are excluded.");
    }
  }

  for (const source of sourceDirectories(paths)) {
    if (collectionLimitReached) break;
    for (const file of source.files) await collectFile(source.root, source.archivePrefix, file);
    for (const directory of source.directories) await walk(source.root, source.archivePrefix, directory);
  }
  resources.sort((left, right) => left.path.localeCompare(right.path));
  outcomes.sort((left, right) => left.path.localeCompare(right.path));
  return { resources, outcomes, truncated: collectionLimitReached };
}

export async function collectOpenChamberResources(paths = getOpenChamberPaths()): Promise<ProfileResource[]> {
  return (await collectOpenChamberResourcesWithReport(paths)).resources;
}

export function createProfileFromResources(
  resources: ProfileResource[],
  device: ProfileDocument["metadata"]["sourceDevice"],
  input: { name: string; description?: string },
  now = new Date(),
): ProfileDocument {
  const timestamp = now.toISOString();
  return {
    schemaVersion: 1,
    metadata: {
      id: randomUUID(),
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      createdAt: timestamp,
      updatedAt: timestamp,
      profileVersion: 1,
      sourceDevice: {
        id: device.id,
        name: device.name,
        os: platform(),
        arch: arch(),
        ...(device.openChamberVersion ? { openChamberVersion: device.openChamberVersion } : {}),
        ...(device.chamberSyncVersion ? { chamberSyncVersion: device.chamberSyncVersion } : {}),
      },
      compatibleOpenChamber: ">=2.0.0",
    },
    resources,
  };
}

export function defaultDevice(name = "This device", id = `device-${randomUUID()}`): ProfileDocument["metadata"]["sourceDevice"] {
  return { id, name, os: platform(), arch: arch() };
}

export function relativeToRoot(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}
