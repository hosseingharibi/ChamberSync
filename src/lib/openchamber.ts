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

const MAX_TOTAL_BYTES = 48 * 1024 * 1024;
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

export async function collectOpenChamberResources(paths = getOpenChamberPaths()): Promise<ProfileResource[]> {
  const resources: ProfileResource[] = [];
  let totalSize = 0;

async function collectFile(root: string, prefix: string, relativePath: string): Promise<void> {
    if (!eligible(relativePath)) return;
    const source = resolve(root, relativePath);
    const targetRoot = resolve(root);
    if (source !== targetRoot && !source.startsWith(`${targetRoot}${sep}`)) return;
    if (!await hasSafePathComponents(root, relativePath, "file")) return;
    let info;
    try { info = await lstat(source); } catch { return; }
    if (info.size > MAX_PROFILE_RESOURCE_BYTES || totalSize + info.size > MAX_TOTAL_BYTES) return;

    const bytes = await readFile(source);
    const ext = extname(relativePath).toLowerCase();
    const isBinary = binaryExtensions.has(ext);
    let content: string;
    let encoding: ProfileResource["encoding"];
    if (isBinary) {
      if (containsLikelyCredential(bytes.toString("latin1"))) return;
      content = bytes.toString("base64");
      encoding = "base64";
    } else {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return;
      }
      if (ext === ".json") {
        try {
          const parsed: unknown = JSON.parse(text);
          text = `${JSON.stringify(sanitizeConfiguration(parsed), null, 2)}\n`;
        } catch {
          return;
        }
      } else {
        text = sanitizeText(text);
      }
      content = text;
      encoding = "utf8";
    }
    const outputBytes = encoding === "base64" ? Buffer.from(content, "base64") : Buffer.from(content, "utf8");
    totalSize += outputBytes.byteLength;
    const archivePath = `${prefix}/${relativePath.split(sep).join("/")}`;
    resources.push({
      section: sectionFor(archivePath),
      path: archivePath,
      encoding,
      content,
      size: outputBytes.byteLength,
      sha256: hashContent(outputBytes),
    });
  }

  async function walk(root: string, prefix: string, directory: string): Promise<void> {
    if (!await hasSafePathComponents(root, directory, "directory")) return;
    let entries;
    try {
      entries = await readdir(join(root, directory), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const relativePath = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(root, prefix, relativePath);
      else await collectFile(root, prefix, relativePath);
    }
  }

  for (const source of sourceDirectories(paths)) {
    for (const file of source.files) await collectFile(source.root, source.archivePrefix, file);
    for (const directory of source.directories) await walk(source.root, source.archivePrefix, directory);
  }
  return resources.sort((left, right) => left.path.localeCompare(right.path));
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
