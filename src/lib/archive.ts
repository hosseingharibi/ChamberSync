import { strToU8, Unzip, UnzipInflate, UnzipPassThrough, zipSync } from "fflate";
import {
  bytesForResource,
  hashContent,
  isSafeRelativePath,
  sanitizeConfiguration,
  sanitizeProfileResources,
  sanitizeText,
  validateProfile,
  type ProfileDocument,
  type ProfileResource,
} from "@/lib/profile";

const ARCHIVE_FORMAT = "chambersync-profile";
const ARCHIVE_VERSION = 1;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 128 * 1024 * 1024;
const MAX_ARCHIVE_ITEMS = 10_000;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_RESOURCE_BYTES = 32 * 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

interface ArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  archiveVersion: number;
  schemaVersion: number;
  metadata: ProfileDocument["metadata"];
  resources: Array<Omit<ProfileResource, "content"> & { archivePath: string }>;
}

function preflightZip(bytes: Uint8Array): void {
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_ARCHIVE_BYTES) throw new Error("Archive size is outside the supported limit.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 65_557);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= minEocd; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Archive directory is missing or truncated.");
  const entryCount = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw new Error("ZIP64 archives are not supported.");
  if (entryCount > MAX_ARCHIVE_ITEMS || directoryOffset + directorySize > eocd) throw new Error("Archive contains too many entries or an invalid directory.");

  let cursor = directoryOffset;
  let expandedSize = 0;
  const names = new Set<string>();
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > directoryOffset + directorySize || view.getUint32(cursor, true) !== 0x02014b50) throw new Error("Archive directory entry is invalid.");
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > directoryOffset + directorySize) throw new Error("Archive directory entry is truncated.");
    if ((flags & 1) !== 0) throw new Error("Encrypted archives are not supported.");
    if (method !== 0 && method !== 8) throw new Error("Archive uses an unsupported compression method.");
    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || uncompressedSize > MAX_EXPANDED_BYTES) throw new Error("Archive entry exceeds the supported limit.");
    expandedSize += uncompressedSize;
    if (expandedSize > MAX_EXPANDED_BYTES) throw new Error("Expanded archive exceeds the 128 MiB limit.");
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    let name: string;
    try { name = new TextDecoder("utf-8", { fatal: true }).decode(nameBytes); }
    catch { throw new Error("Archive contains a filename that is not valid UTF-8."); }
    const isDirectory = name.endsWith("/");
    const safeName = isDirectory ? name.slice(0, -1) : name;
    const portableName = safeName.normalize("NFC").toLowerCase();
    if (!isSafeRelativePath(safeName) || names.has(portableName)) throw new Error("Archive contains an unsafe or duplicate path.");
    if (!isDirectory && uncompressedSize > MAX_RESOURCE_BYTES) throw new Error("An archive file exceeds the 32 MiB limit.");
    names.add(portableName);
    cursor = end;
  }
  if (cursor !== directoryOffset + directorySize) throw new Error("Archive directory size is inconsistent.");
}

function unzipBounded(bytes: Uint8Array): Record<string, Uint8Array> {
  const files = Object.create(null) as Record<string, Uint8Array>;
  let expandedSize = 0;
  let count = 0;
  let failure: Error | undefined;
  const unzip = new Unzip((file) => {
    count += 1;
    if (count > MAX_ARCHIVE_ITEMS) {
      failure = new Error("Archive contains too many entries.");
      file.terminate();
      return;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (error) {
        failure = new Error("Archive decompression failed.");
        file.terminate();
        return;
      }
      size += chunk.byteLength;
      expandedSize += chunk.byteLength;
      if (size > 32 * 1024 * 1024 || expandedSize > MAX_EXPANDED_BYTES) {
        failure = new Error("Expanded archive exceeds the supported file or total size limit.");
        file.terminate();
        return;
      }
      chunks.push(chunk);
      if (final) {
        const output = new Uint8Array(size);
        let offset = 0;
        for (const part of chunks) { output.set(part, offset); offset += part.byteLength; }
        files[file.name] = output;
      }
    };
    try {
      file.start();
    } catch {
      failure = new Error("Archive uses an unsupported or invalid compression stream.");
      file.terminate();
    }
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
  } catch {
    throw failure ?? new Error("Archive could not be decompressed safely.");
  }
  if (failure) throw failure;
  return files;
}

export function encodeProfileArchive(profile: ProfileDocument): Uint8Array {
  const portable = sanitizeProfileResources(profile);
  const validation = validateProfile(portable);
  if (!validation.valid) throw new Error(`Cannot export invalid profile: ${validation.issues.join(" ")}`);

  const entries: Record<string, Uint8Array> = {};
  const resources = portable.resources.map((resource) => {
    const archivePath = `payload/${resource.section}/${resource.path}`;
    if (!isSafeRelativePath(archivePath)) throw new Error(`Unsafe resource path: ${resource.path}`);
    entries[archivePath] = bytesForResource(resource);
    const descriptor = {
      section: resource.section,
      path: resource.path,
      encoding: resource.encoding,
      size: resource.size,
      sha256: resource.sha256,
    };
    return { ...descriptor, archivePath };
  });
  const manifest: ArchiveManifest = {
    format: ARCHIVE_FORMAT,
    archiveVersion: ARCHIVE_VERSION,
    schemaVersion: portable.schemaVersion,
    metadata: portable.metadata,
    resources,
  };
  const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
  if (manifestBytes.byteLength > MAX_MANIFEST_BYTES) throw new Error("Profile manifest exceeds the supported limit.");
  entries["manifest.json"] = manifestBytes;
  const bytes = zipSync(entries, { level: 6 });
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw new Error("Profile archive exceeds the 64 MiB limit.");
  return bytes;
}

export async function decodeProfileArchive(bytes: Uint8Array): Promise<ProfileDocument> {
  preflightZip(bytes);
  const files = unzipBounded(bytes);
  const manifestFile = files["manifest.json"];
  if (!manifestFile || manifestFile.byteLength > MAX_MANIFEST_BYTES) throw new Error("Archive manifest is missing or too large.");

  let manifest: ArchiveManifest;
  try {
    manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestFile)) as ArchiveManifest;
  } catch {
    throw new Error("Archive manifest is not valid UTF-8 JSON.");
  }
  if (
    !manifest || typeof manifest !== "object" ||
    manifest.format !== ARCHIVE_FORMAT || manifest.archiveVersion !== ARCHIVE_VERSION ||
    !Array.isArray(manifest.resources) || manifest.resources.length > MAX_ARCHIVE_ITEMS ||
    !manifest.metadata || typeof manifest.metadata !== "object"
  ) throw new Error("Unsupported or malformed profile archive manifest.");

  const expectedPaths = new Set(["manifest.json"]);
  const resources: ProfileResource[] = manifest.resources.map((descriptor) => {
    if (
      !descriptor || typeof descriptor !== "object" ||
      typeof descriptor.section !== "string" || typeof descriptor.path !== "string" ||
      (descriptor.encoding !== "utf8" && descriptor.encoding !== "base64") ||
      !Number.isSafeInteger(descriptor.size) || descriptor.size < 0 || descriptor.size > MAX_RESOURCE_BYTES ||
      typeof descriptor.sha256 !== "string" || !SHA256_PATTERN.test(descriptor.sha256) ||
      typeof descriptor.archivePath !== "string" || !isSafeRelativePath(descriptor.archivePath)
    ) throw new Error("Archive has an invalid resource descriptor.");
    const expectedPath = `payload/${descriptor.section}/${descriptor.path}`;
    if (descriptor.archivePath !== expectedPath || expectedPaths.has(expectedPath)) throw new Error("Archive resource path does not match its profile section and path.");
    expectedPaths.add(expectedPath);
    const content = files[expectedPath];
    if (!content) throw new Error(`Archive is missing ${descriptor.archivePath}.`);
    if (content.byteLength !== descriptor.size) throw new Error(`Archive resource size mismatch: ${descriptor.path}.`);
    if (hashContent(content) !== descriptor.sha256) throw new Error(`Archive resource SHA-256 integrity check failed: ${descriptor.path}.`);
    const base = { section: descriptor.section, path: descriptor.path, encoding: descriptor.encoding, size: descriptor.size, sha256: descriptor.sha256 };
    let raw: string;
    if (descriptor.encoding === "base64") {
      raw = Buffer.from(content).toString("base64");
    } else {
      try { raw = new TextDecoder("utf-8", { fatal: true }).decode(content); }
      catch { throw new Error(`Archive resource is not valid UTF-8: ${descriptor.path}.`); }
    }
    let result = { ...base, content: raw } as ProfileResource;
    if (descriptor.encoding === "utf8" && descriptor.path.toLowerCase().endsWith(".json")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error(`Invalid JSON profile resource: ${descriptor.path}.`);
      }
      raw = `${JSON.stringify(sanitizeConfiguration(parsed), null, 2)}\n`;
      result = { ...result, content: raw, size: Buffer.byteLength(raw), sha256: hashContent(raw) };
    } else if (descriptor.encoding === "utf8") {
      raw = sanitizeText(raw);
      result = { ...result, content: raw, size: Buffer.byteLength(raw), sha256: hashContent(raw) };
    }
    return result;
  });

  for (const name of Object.keys(files)) {
    if (!expectedPaths.has(name)) throw new Error("Archive contains an undeclared entry.");
  }
  const profile: ProfileDocument = { schemaVersion: manifest.schemaVersion, metadata: manifest.metadata, resources };
  const validation = validateProfile(profile);
  if (!validation.valid) throw new Error(`Profile validation failed: ${validation.issues.join(" ")}`);
  return profile;
}
