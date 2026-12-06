import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { arch, homedir, platform } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { hashContent, validateProfile, type ProfileDocument } from "@/lib/profile";

interface BackupRecord {
  id: string;
  createdAt: string;
  reason: string;
  profile: ProfileDocument;
  sha256: string;
}

interface ApplyTransactionBackupRecord {
  id: string;
  createdAt: string;
  reason: string;
  files: Array<{ path: string; existed: boolean; content?: string; sha256: string }>;
  sha256: string;
}

export interface ApplyTransactionBackupInput {
  path: string;
  bytes?: Uint8Array;
}

export interface ApplyTransactionBackupSummary {
  id: string;
  createdAt: string;
}

export interface BackupSummary {
  id: string;
  createdAt: string;
  reason: string;
  profileId: string;
  profileName: string;
  valid: boolean;
}

export interface DeviceRecord {
  id: string;
  name: string;
  os: string;
  arch: string;
  createdAt: string;
}

export interface ActivityRecord {
  id: string;
  type: "profile-created" | "profile-updated" | "profile-imported" | "profile-applied" | "profile-deleted" | "backup-created" | "profile-synced";
  profileId: string;
  profileName: string;
  createdAt: string;
  detail: string;
  changeCount: number;
}

export function getAppDataDirectory(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const home = env.HOME || env.USERPROFILE || homedir();
  const base = env.CHAMBERSYNC_DATA_DIR || env.XDG_DATA_HOME || join(home, ".local", "share");
  return resolve(env.CHAMBERSYNC_DATA_DIR ? base : join(base, "chambersync"));
}

export class ProfileStore {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly root: string) {
    this.root = resolve(root);
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolveQueue) => { release = resolveQueue; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  private async ensureRoot(): Promise<void> {
    await this.ensureRealDirectory(this.root);
    await this.ensureRealDirectory(join(this.root, "profiles"));
    await this.ensureRealDirectory(join(this.root, "backups"));
  }

  private async ensureRealDirectory(path: string): Promise<void> {
    try {
      const current = await lstat(path);
      if (!current.isDirectory() || current.isSymbolicLink()) throw new Error("Refusing to use a symlink or non-directory for local data.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(path, { recursive: true, mode: 0o700 });
      const created = await lstat(path);
      if (!created.isDirectory() || created.isSymbolicLink()) throw new Error("ChamberSync data path must be a real directory.");
    }
  }

  private profileDirectory(id: string): string {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid profile ID.");
    const directory = resolve(this.root, "profiles", id);
    if (!directory.startsWith(`${resolve(this.root, "profiles")}/`)) throw new Error("Invalid profile storage path.");
    return directory;
  }

  private async writeJsonAtomic(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporaryPath, path);
  }

  private async readJson(path: string): Promise<unknown> {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  }

  private async writeSnapshot(profile: ProfileDocument): Promise<void> {
    const directory = join(this.profileDirectory(profile.metadata.id), "versions");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const filename = `${String(profile.metadata.profileVersion).padStart(6, "0")}.json`;
    await this.writeJsonAtomic(join(directory, filename), profile);
  }

  private async backup(profile: ProfileDocument, reason: string): Promise<BackupSummary> {
    const createdAt = new Date().toISOString();
    const id = `${profile.metadata.id}-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const record: BackupRecord = {
      id,
      createdAt,
      reason,
      profile,
      sha256: hashContent(JSON.stringify(profile)),
    };
    const path = join(this.root, "backups", `${id}.json`);
    await this.writeJsonAtomic(path, record);
    const persisted = await this.readJson(path) as BackupRecord;
    if (
      persisted.sha256 !== hashContent(JSON.stringify(persisted.profile)) ||
      !validateProfile(persisted.profile).valid
    ) throw new Error("Backup integrity verification failed; the requested operation was not started.");
    return { id, createdAt, reason, profileId: profile.metadata.id, profileName: profile.metadata.name, valid: true };
  }

  async createApplyTransactionBackup(files: ApplyTransactionBackupInput[], reason = "before profile restoration"): Promise<ApplyTransactionBackupSummary> {
    if (files.length === 0 || files.length > 10_000) throw new Error("Apply backup file count is outside the supported limit.");
    const seen = new Set<string>();
    let totalBytes = 0;
    const entries = files.map(({ path, bytes }) => {
      const target = resolve(path);
      if (!isAbsolute(path) || target !== path || seen.has(target)) throw new Error("Apply backup contains an invalid or duplicate target path.");
      seen.add(target);
      const content = bytes ? Buffer.from(bytes).toString("base64") : undefined;
      const size = bytes?.byteLength ?? 0;
      totalBytes += size;
      if (totalBytes > 128 * 1024 * 1024) throw new Error("Apply backup exceeds the 128 MiB limit.");
      return { path: target, existed: bytes !== undefined, ...(content !== undefined ? { content } : {}), sha256: hashContent(bytes ?? new Uint8Array()) };
    });
    return this.exclusive(async () => {
      await this.ensureRoot();
      const id = `apply-${Date.now()}-${randomUUID()}`;
      const createdAt = new Date().toISOString();
      const body = { id, createdAt, reason, files: entries };
      const record: ApplyTransactionBackupRecord = { ...body, sha256: hashContent(JSON.stringify(body)) };
      const directory = join(this.root, "backups", "transactions");
      await this.ensureRealDirectory(directory);
      const path = join(directory, `${id}.json`);
      await this.writeJsonAtomic(path, record);
      const persisted = await this.readJson(path) as ApplyTransactionBackupRecord;
      this.validateApplyTransactionBackup(persisted);
      return { id, createdAt };
    });
  }

  async readApplyTransactionBackup(id: string): Promise<ApplyTransactionBackupRecord> {
    if (!/^apply-[a-zA-Z0-9_-]{1,200}$/.test(id)) throw new Error("Invalid apply backup ID.");
    const record = await this.readJson(join(this.root, "backups", "transactions", `${id}.json`)) as ApplyTransactionBackupRecord;
    this.validateApplyTransactionBackup(record);
    return record;
  }

  private validateApplyTransactionBackup(record: ApplyTransactionBackupRecord): void {
    if (!record || typeof record !== "object" || !Array.isArray(record.files)) throw new Error("Apply backup is malformed.");
    const { sha256, ...body } = record;
    if (typeof sha256 !== "string" || sha256 !== hashContent(JSON.stringify(body))) throw new Error("Apply backup integrity verification failed.");
    const seen = new Set<string>();
    for (const file of record.files) {
      if (!file || typeof file.path !== "string" || !isAbsolute(file.path) || resolve(file.path) !== file.path || seen.has(file.path)) throw new Error("Apply backup contains an invalid target.");
      seen.add(file.path);
      if (typeof file.existed !== "boolean" || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Apply backup file metadata is invalid.");
      const bytes = file.existed && typeof file.content === "string" ? Buffer.from(file.content, "base64") : new Uint8Array();
      if ((file.existed && (typeof file.content !== "string" || bytes.toString("base64") !== file.content)) || (!file.existed && file.content !== undefined) || hashContent(bytes) !== file.sha256) throw new Error("Apply backup file integrity verification failed.");
    }
  }

  async listProfiles(): Promise<ProfileDocument[]> {
    await this.ensureRoot();
    const entries = await readdir(join(this.root, "profiles"), { withFileTypes: true });
    const profiles: ProfileDocument[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      try {
        const value = await this.readJson(join(this.profileDirectory(entry.name), "profile.json"));
        const validation = validateProfile(value);
        if (validation.valid) profiles.push(value as ProfileDocument);
      } catch {
        // A corrupt individual record is not returned as if it were a valid profile.
      }
    }
    return profiles.sort((left, right) => right.metadata.updatedAt.localeCompare(left.metadata.updatedAt));
  }

  async get(id: string): Promise<ProfileDocument | null> {
    await this.ensureRoot();
    try {
      const value = await this.readJson(join(this.profileDirectory(id), "profile.json"));
      const validation = validateProfile(value);
      if (!validation.valid) throw new Error(`Stored profile is invalid: ${validation.issues.join(" ")}`);
      return value as ProfileDocument;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async create(profile: ProfileDocument): Promise<ProfileDocument> {
    return this.exclusive(async () => {
      await this.ensureRoot();
      const validation = validateProfile(profile);
      if (!validation.valid) throw new Error(`Profile validation failed: ${validation.issues.join(" ")}`);
      if (await this.get(profile.metadata.id)) throw new Error("A profile with this ID already exists.");
      await mkdir(this.profileDirectory(profile.metadata.id), { recursive: false, mode: 0o700 });
      await this.writeJsonAtomic(join(this.profileDirectory(profile.metadata.id), "profile.json"), profile);
      await this.writeSnapshot(profile);
      return profile;
    });
  }

  async update(profile: ProfileDocument): Promise<ProfileDocument> {
    return this.exclusive(async () => {
      const validation = validateProfile(profile);
      if (!validation.valid) throw new Error(`Profile validation failed: ${validation.issues.join(" ")}`);
      const current = await this.get(profile.metadata.id);
      if (!current) throw new Error("Profile does not exist.");
      if (profile.metadata.profileVersion <= current.metadata.profileVersion) throw new Error("Profile version must increase when a profile changes.");
      await this.backup(current, "before profile update");
      await this.writeJsonAtomic(join(this.profileDirectory(profile.metadata.id), "profile.json"), profile);
      await this.writeSnapshot(profile);
      return profile;
    });
  }

  async duplicate(id: string, name: string): Promise<ProfileDocument> {
    const existing = await this.get(id);
    if (!existing) throw new Error("Profile does not exist.");
    const copy: ProfileDocument = {
      ...existing,
      metadata: {
        ...existing.metadata,
        id: randomUUID(),
        name: name.trim().slice(0, 120) || `${existing.metadata.name} copy`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        profileVersion: 1,
      },
      resources: existing.resources.map((resource) => ({ ...resource })),
    };
    return this.create(copy);
  }

  async delete(id: string): Promise<void> {
    await this.exclusive(async () => {
      const existing = await this.get(id);
      if (!existing) throw new Error("Profile does not exist.");
      await this.backup(existing, "before profile deletion");
      const directory = this.profileDirectory(id);
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Refusing to remove an unexpected profile path.");
      await rm(directory, { recursive: true, force: false });
    });
  }

  async restoreVersion(id: string, version: number): Promise<ProfileDocument> {
    const current = await this.get(id);
    if (!current) throw new Error("Profile does not exist.");
    if (!Number.isInteger(version) || version < 1) throw new Error("Invalid profile version.");
    const snapshot = await this.readJson(join(this.profileDirectory(id), "versions", `${String(version).padStart(6, "0")}.json`));
    const validation = validateProfile(snapshot);
    if (!validation.valid) throw new Error("The selected profile snapshot is invalid.");
    const source = snapshot as ProfileDocument;
    return this.update({
      ...source,
      metadata: {
        ...source.metadata,
        id,
        createdAt: current.metadata.createdAt,
        updatedAt: new Date().toISOString(),
        profileVersion: current.metadata.profileVersion + 1,
      },
    });
  }

  async createBackup(id: string, reason = "manual backup"): Promise<BackupSummary> {
    const profile = await this.get(id);
    if (!profile) throw new Error("Profile does not exist.");
    return this.backup(profile, reason);
  }

  async createBackupSnapshot(profile: ProfileDocument, reason = "before restore"): Promise<BackupSummary> {
    const validation = validateProfile(profile);
    if (!validation.valid) throw new Error(`Backup profile validation failed: ${validation.issues.join(" ")}`);
    await this.ensureRoot();
    return this.backup(profile, reason);
  }

  async getDevice(): Promise<DeviceRecord> {
    await this.ensureRoot();
    const path = join(this.root, "device.json");
    try {
      const value = await this.readJson(path) as DeviceRecord;
      if (value.id && value.name && value.os && value.arch && value.createdAt) return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const device: DeviceRecord = { id: `device-${randomUUID()}`, name: "This device", os: platform(), arch: arch(), createdAt: new Date().toISOString() };
    await this.writeJsonAtomic(path, device);
    return device;
  }

  async renameDevice(name: string): Promise<DeviceRecord> {
    if (!name.trim() || name.trim().length > 80) throw new Error("Device name must be between 1 and 80 characters.");
    const device = await this.getDevice();
    const updated = { ...device, name: name.trim() };
    await this.writeJsonAtomic(join(this.root, "device.json"), updated);
    return updated;
  }

  async recordActivity(activity: Omit<ActivityRecord, "id" | "createdAt">): Promise<ActivityRecord> {
    await this.ensureRoot();
    const path = join(this.root, "history.json");
    let records: ActivityRecord[] = [];
    try {
      const value = await this.readJson(path);
      if (Array.isArray(value)) records = value as ActivityRecord[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const record: ActivityRecord = { ...activity, id: randomUUID(), createdAt: new Date().toISOString() };
    await this.writeJsonAtomic(path, [record, ...records].slice(0, 500));
    return record;
  }

  async listActivity(): Promise<ActivityRecord[]> {
    await this.ensureRoot();
    try {
      const value = await this.readJson(join(this.root, "history.json"));
      return Array.isArray(value) ? value as ActivityRecord[] : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async listBackups(): Promise<BackupSummary[]> {
    await this.ensureRoot();
    const entries = await readdir(join(this.root, "backups"), { withFileTypes: true });
    const backups: BackupSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const value = await this.readJson(join(this.root, "backups", entry.name)) as BackupRecord;
        const valid = Boolean(value.profile && validateProfile(value.profile).valid && value.sha256 === hashContent(JSON.stringify(value.profile)));
        backups.push({
          id: value.id,
          createdAt: value.createdAt,
          reason: value.reason,
          profileId: value.profile.metadata.id,
          profileName: value.profile.metadata.name,
          valid,
        });
      } catch {
        backups.push({ id: entry.name, createdAt: "", reason: "Unreadable backup", profileId: "", profileName: "", valid: false });
      }
    }
    return backups.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async restoreBackup(backupId: string): Promise<ProfileDocument> {
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(backupId)) throw new Error("Invalid backup ID.");
    const record = await this.readJson(join(this.root, "backups", `${backupId}.json`)) as BackupRecord;
    if (record.sha256 !== hashContent(JSON.stringify(record.profile)) || !validateProfile(record.profile).valid) throw new Error("Backup integrity validation failed.");
    const current = await this.get(record.profile.metadata.id);
    if (!current) return this.create(record.profile);
    return this.update({
      ...record.profile,
      metadata: { ...record.profile.metadata, createdAt: current.metadata.createdAt, updatedAt: new Date().toISOString(), profileVersion: current.metadata.profileVersion + 1 },
    });
  }
}

const STORE_SYMBOL = Symbol.for("chambersync.profile-store");
type GlobalStore = typeof globalThis & { [STORE_SYMBOL]?: ProfileStore };

export function getProfileStore(): ProfileStore {
  const globalStore = globalThis as GlobalStore;
  globalStore[STORE_SYMBOL] ??= new ProfileStore(getAppDataDirectory());
  return globalStore[STORE_SYMBOL];
}
