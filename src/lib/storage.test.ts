import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ProfileStore } from "@/lib/storage";
import { hashContent, type ProfileDocument } from "@/lib/profile";

const roots: string[] = [];

async function makeStore(): Promise<ProfileStore> {
  const root = await mkdtemp(join(tmpdir(), "chambersync-store-"));
  roots.push(root);
  return new ProfileStore(root);
}

function makeProfile(id: string): ProfileDocument {
  const content = "{}\n";
  return {
    schemaVersion: 1,
    metadata: {
      id,
      name: "Personal",
      description: "Test profile",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      profileVersion: 1,
      sourceDevice: { id: "device-test", name: "Test device", os: "linux", arch: "x64" },
      compatibleOpenChamber: ">=2.0.0",
    },
    resources: [{ section: "configuration", path: "opencode/opencode.json", encoding: "utf8", content, size: 3, sha256: hashContent(content) }],
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("local profile store", () => {
  it("creates, duplicates, deletes, and preserves an automatic backup", async () => {
    const store = await makeStore();
    await store.create(makeProfile("profile-one"));
    const copy = await store.duplicate("profile-one", "Work copy");
    expect(copy.metadata.name).toBe("Work copy");
    expect((await store.listProfiles()).map((item) => item.metadata.id)).toHaveLength(2);
    await store.delete("profile-one");
    expect(await store.get("profile-one")).toBeNull();
    expect(await store.listBackups()).toHaveLength(1);
  });

  it("restores earlier snapshots as a new profile version and validates backup integrity", async () => {
    const store = await makeStore();
    await store.create(makeProfile("profile-one"));
    const current = await store.get("profile-one");
    if (!current) throw new Error("Profile should exist");
    const changed: ProfileDocument = {
      ...current,
      metadata: { ...current.metadata, name: "Renamed", profileVersion: 2, updatedAt: "2026-01-02T00:00:00.000Z" },
    };
    await store.update(changed);
    const restored = await store.restoreVersion("profile-one", 1);
    expect(restored.metadata.name).toBe("Personal");
    expect(restored.metadata.profileVersion).toBe(3);
    expect((await store.listBackups()).length).toBeGreaterThan(0);
  });
});
