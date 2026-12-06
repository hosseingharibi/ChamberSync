import { createHash } from "node:crypto";

export const PROFILE_SCHEMA_VERSION = 1;
export const MAX_PROFILE_RESOURCE_BYTES = 32 * 1024 * 1024;

export type ProfileSection =
  | "configuration"
  | "mcp"
  | "skills"
  | "settings"
  | "themes"
  | "providers"
  | "agents"
  | "commands"
  | "plugins"
  | "sessions";

export interface SourceDevice {
  id: string;
  name: string;
  os: string;
  arch: string;
  openChamberVersion?: string;
  chamberSyncVersion?: string;
}

export interface ProfileResource {
  section: ProfileSection;
  path: string;
  encoding: "utf8" | "base64";
  content: string;
  size: number;
  sha256: string;
}

export interface ProfileDocument {
  schemaVersion: number;
  metadata: {
    id: string;
    name: string;
    description: string;
    createdAt: string;
    updatedAt: string;
    profileVersion: number;
    sourceDevice: SourceDevice;
    compatibleOpenChamber: string;
  };
  resources: ProfileResource[];
}

export interface ValidationResult {
  valid: boolean;
  issues: string[];
}

export interface ResourceChange {
  kind: "added" | "modified" | "deleted";
  resource: ProfileResource;
  previous?: ProfileResource;
}

const sections = new Set<ProfileSection>([
  "configuration", "mcp", "skills", "settings", "themes", "providers", "agents", "commands", "plugins", "sessions",
]);
const textResourceExtensions = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".xml"]);
const binaryResourceExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".woff", ".woff2", ".ttf", ".otf"]);

function isSectionPathAllowed(section: ProfileSection, path: string): boolean {
  if (!isAllowedPortableResourcePath(path)) return false;
  if (section === "configuration") return ["opencode/opencode.json", "opencode/config.json", "opencode/AGENTS.md"].includes(path);
  if (section === "agents") return path.startsWith("opencode/agents/");
  if (section === "skills") return path.startsWith("opencode/skills/");
  if (section === "commands") return path.startsWith("opencode/commands/");
  if (section === "settings") return ["openchamber/settings.json", "openchamber/preferences.json", "openchamber/routing.json"].includes(path);
  if (section === "themes") return path.startsWith("openchamber/themes/");
  return path.startsWith("opencode/") || path.startsWith("openchamber/");
}

const forbiddenKeys = /(?:api[_-]?key|\bkey\b|token|auth(?:entication|orization)?|credential|password|secret|private[_-]?key|cookie|header|^env$|lastdirectory|homedirectory|securityscopedbookmarks|desktopwindowstate|activeprojectid|permissionautoaccept|sessionid)/i;
const excludedPathPart = /(?:^\.env(?:\.|$)|(?:^|[._-])(?:api[_-]?key|auth(?:entication|orization)?|oauth|credentials?|secrets?|identity|access[_-]?token|refresh[_-]?token|password|private.?key|history|cache|sessions?|database|sqlite|backups?|logs?)(?:$|[._-]))/i;
const textCredentialPatterns = [
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  /\b(sk-[A-Za-z0-9_-]{20,})\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(glpat-[A-Za-z0-9_-]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{20,})\b/g,
  /\b(hf_[A-Za-z0-9]{20,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(AIza[0-9A-Za-z_-]{35})\b/g,
];

export function hashContent(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

export function resourceIdentity(resource: Pick<ProfileResource, "section" | "path">): string {
  return `${resource.section}:${resource.path.normalize("NFC").toLowerCase()}`;
}

export function isSafeRelativePath(value: string): boolean {
  if (!value || value.includes("\0") || value.includes("\\") || value.startsWith("/") || /^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split("/");
  return segments.every((segment) => {
    const deviceName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
    return segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes(":") && !/[. ]$/.test(segment) && !deviceName.test(segment);
  });
}

export function isAllowedPortableResourcePath(value: string): boolean {
  return isSafeRelativePath(value) && value.split("/").every((part) => !part.startsWith(".") && !excludedPathPart.test(part));
}

export function bytesForResource(resource: ProfileResource): Uint8Array {
  return resource.encoding === "base64"
    ? new Uint8Array(Buffer.from(resource.content, "base64"))
    : new TextEncoder().encode(resource.content);
}

export function validateProfile(value: unknown): ValidationResult {
  const issues: string[] = [];
  if (!value || typeof value !== "object") return { valid: false, issues: ["Profile must be an object."] };

  const candidate = value as Partial<ProfileDocument>;
  if (candidate.schemaVersion !== PROFILE_SCHEMA_VERSION) issues.push(`Unsupported profile schema version: ${String(candidate.schemaVersion)}.`);
  const metadata = candidate.metadata;
  if (!metadata || typeof metadata !== "object") {
    issues.push("Profile metadata is missing.");
  } else {
    if (typeof metadata.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(metadata.id)) issues.push("Profile ID is invalid.");
    if (typeof metadata.name !== "string" || !metadata.name.trim() || metadata.name.length > 120) issues.push("Profile name is required and must be under 120 characters.");
    if (typeof metadata.description !== "string" || metadata.description.length > 1000) issues.push("Profile description must be under 1000 characters.");
    if (typeof metadata.profileVersion !== "number" || !Number.isInteger(metadata.profileVersion) || metadata.profileVersion < 1) issues.push("Profile version must be a positive integer.");
    for (const field of ["createdAt", "updatedAt"] as const) {
      if (typeof metadata[field] !== "string" || Number.isNaN(Date.parse(metadata[field]))) issues.push(`${field} must be an ISO-compatible date.`);
    }
    const device = metadata.sourceDevice;
    if (!device || typeof device !== "object" || !device.id || !device.name || !device.os || !device.arch) issues.push("Source device metadata is incomplete.");
  }

  if (!Array.isArray(candidate.resources)) {
    issues.push("Profile resources must be an array.");
  } else {
    const seen = new Set<string>();
    for (const [index, resource] of candidate.resources.entries()) {
      if (!resource || typeof resource !== "object") {
        issues.push(`Resource ${index + 1} is invalid.`);
        continue;
      }
      const item = resource as ProfileResource;
      if (!sections.has(item.section)) issues.push(`Resource ${index + 1} has an unsupported section.`);
      if (typeof item.path !== "string" || !isSectionPathAllowed(item.section, item.path)) issues.push(`Resource ${index + 1} has an unsafe, hidden, or unsupported relative path.`);
      const identity = resourceIdentity(item);
      if (seen.has(identity)) issues.push(`Duplicate resource: ${identity}.`);
      seen.add(identity);
      if (item.encoding !== "utf8" && item.encoding !== "base64") issues.push(`Resource ${identity} has an unsupported encoding.`);
      if (typeof item.content !== "string") {
        issues.push(`Resource ${identity} content must be a string.`);
        continue;
      }
      const extension = item.path.slice(item.path.lastIndexOf(".")).toLowerCase();
      if (item.encoding === "utf8" && !textResourceExtensions.has(extension)) issues.push(`Resource ${identity} has an unsupported text file type.`);
      if (item.encoding === "base64" && (!binaryResourceExtensions.has(extension) || !["skills", "themes"].includes(item.section))) issues.push(`Resource ${identity} has an unsupported binary file type.`);
      const bytes = bytesForResource(item);
      if (item.encoding === "base64" && Buffer.from(item.content, "base64").toString("base64") !== item.content) issues.push(`Resource ${identity} has invalid base64 encoding.`);
      if (bytes.byteLength > MAX_PROFILE_RESOURCE_BYTES) issues.push(`Resource ${identity} exceeds the 32 MiB limit.`);
      if (item.size !== bytes.byteLength) issues.push(`Resource ${identity} has an invalid size.`);
      if (!/^[a-f0-9]{64}$/.test(item.sha256) || hashContent(bytes) !== item.sha256) issues.push(`Resource ${identity} failed its SHA-256 integrity check.`);
      const inspectedText = item.encoding === "base64" ? Buffer.from(bytes).toString("latin1") : item.content;
      if (containsLikelyCredential(inspectedText)) issues.push(`Resource ${identity} contains credential-like material.`);
    }
  }
  return { valid: issues.length === 0, issues };
}

export function sanitizeConfiguration(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeConfiguration);
  if (!value || typeof value !== "object") return value;
  const clean = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKeys.test(key)) continue;
    clean[key] = sanitizeConfiguration(child);
  }
  return clean;
}

export function sanitizeText(content: string): string {
  let sanitized = content;
  for (const pattern of textCredentialPatterns) sanitized = sanitized.replace(pattern, "[REDACTED]");
  return sanitized
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, "$1[REDACTED]")
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key|authorization|password|secret|token)\s*[:=]\s*["']?)[^\s,"'}]+/gi, "$1[REDACTED]");
}

export function containsLikelyCredential(content: string): boolean {
  return textCredentialPatterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(content);
  });
}

export function sanitizeProfileResources(profile: ProfileDocument): ProfileDocument {
  const resources = profile.resources.map((resource) => {
    const bytes = bytesForResource(resource);
    let content = resource.content;
    if (resource.encoding === "base64") {
      if (containsLikelyCredential(Buffer.from(bytes).toString("latin1"))) throw new Error(`Resource ${resource.path} contains credential-like binary data and cannot be exported safely.`);
    } else if (resource.path.toLowerCase().endsWith(".json")) {
      let parsed: unknown;
      try { parsed = JSON.parse(content); } catch { throw new Error(`Invalid JSON resource: ${resource.path}.`); }
      content = sanitizeText(`${JSON.stringify(sanitizeConfiguration(parsed), null, 2)}\n`);
    } else {
      content = sanitizeText(content);
    }
    const sanitizedBytes = resource.encoding === "base64" ? bytes : new TextEncoder().encode(content);
    return { ...resource, content, size: sanitizedBytes.byteLength, sha256: hashContent(sanitizedBytes) };
  });
  return { ...profile, resources };
}

export function diffResources(previous: ProfileResource[], current: ProfileResource[]): ResourceChange[] {
  const before = new Map(previous.map((resource) => [resourceIdentity(resource), resource]));
  const after = new Map(current.map((resource) => [resourceIdentity(resource), resource]));
  const changes: ResourceChange[] = [];

  for (const [identity, resource] of after) {
    const old = before.get(identity);
    if (!old) changes.push({ kind: "added", resource });
    else if (old.sha256 !== resource.sha256) changes.push({ kind: "modified", resource, previous: old });
  }
  for (const [identity, resource] of before) {
    if (!after.has(identity)) changes.push({ kind: "deleted", resource });
  }
  return changes.sort((left, right) => resourceIdentity(left.resource).localeCompare(resourceIdentity(right.resource)));
}
