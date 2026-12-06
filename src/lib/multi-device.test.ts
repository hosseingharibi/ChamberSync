import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { applyProfile } from "@/lib/apply";
import { decodeProfileArchive, encodeProfileArchive } from "@/lib/archive";
import { collectOpenChamberResources, createProfileFromResources } from "@/lib/openchamber";
import { ProfileStore } from "@/lib/storage";
import type { ProfileDocument, ProfileSection } from "@/lib/profile";

const tempRoots: string[] = [];
const fakeCredential = "FAKE_CREDENTIAL_FOR_TESTS_DO_NOT_USE_123456";

async function makeDevice(name: string): Promise<{ root: string; openCode: string; openChamber: string; store: ProfileStore }> {
  const root = await mkdtemp(join(tmpdir(), `chambersync-${name}-`));
  tempRoots.push(root);
  const openCode = join(root, "config", "opencode");
  const openChamber = join(root, "config", "openchamber");
  await Promise.all([
    mkdir(join(openCode, "skills"), { recursive: true }),
    mkdir(join(openCode, "agents"), { recursive: true }),
    mkdir(join(openCode, "commands"), { recursive: true }),
    mkdir(join(openChamber, "themes"), { recursive: true }),
  ]);
  return { root, openCode, openChamber, store: new ProfileStore(join(root, "chambersync-data")) };
}

async function seedDeviceA(device: Awaited<ReturnType<typeof makeDevice>>): Promise<void> {
  const config = {
    mcp: { servers: {
      docs: { type: "remote", url: "https://mcp.example.test/docs" },
      search: { type: "remote", url: "https://mcp.example.test/search" },
    } },
    provider: { demo: { name: "Demo", models: { model: { name: "Model" } }, apiKey: fakeCredential } },
    env: { TEST_CREDENTIAL: fakeCredential },
    model: "demo/model",
  };
  await Promise.all([
    writeFile(join(device.openCode, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`),
    writeFile(join(device.openCode, "AGENTS.md"), "# Shared guidance\n"),
    writeFile(join(device.openCode, "skills", "review.md"), "# Review skill\nCheck carefully.\n"),
    writeFile(join(device.openCode, "skills", "supporting.md"), "Reference material.\n"),
    writeFile(join(device.openCode, "agents", "reviewer.md"), "# Reviewer agent\n"),
    writeFile(join(device.openCode, "commands", "review.md"), "# Review command\n"),
    writeFile(join(device.openChamber, "settings.json"), "{\"theme\":\"night\"}\n"),
    writeFile(join(device.openChamber, "preferences.json"), "{\"density\":\"compact\"}\n"),
    writeFile(join(device.openChamber, "themes", "night.json"), "{\"name\":\"Night\",\"colors\":{}}\n"),
  ]);
}

async function capture(device: Awaited<ReturnType<typeof makeDevice>>, base?: ProfileDocument): Promise<ProfileDocument> {
  const resources = await collectOpenChamberResources({ openCode: device.openCode, openChamber: device.openChamber });
  const fresh = createProfileFromResources(resources, { id: "device-a", name: "Device A", os: "linux", arch: "x64" }, { name: "Travel" });
  return base ? { ...base, metadata: { ...base.metadata, profileVersion: base.metadata.profileVersion + 1 }, resources } : fresh;
}

async function transfer(
  profile: ProfileDocument,
  selections: ProfileSection[],
  device: Awaited<ReturnType<typeof makeDevice>>,
  decisions?: Record<string, "replace" | "keep">,
): Promise<void> {
  const archive = encodeProfileArchive(profile);
  const imported = await decodeProfileArchive(archive);
  await applyProfile(imported, { openCode: device.openCode, openChamber: device.openChamber }, device.store, { sections: selections, decisions });
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("isolated multi-device profile transfer", () => {
  it("exports portable resources from Device A and writes them into Device B application roots", async () => {
    const deviceA = await makeDevice("device-a");
    const deviceB = await makeDevice("device-b");
    await seedDeviceA(deviceA);
    await writeFile(join(deviceB.openCode, "unrelated.txt"), "Device B only\n");
    const profile = await capture(deviceA);
    const archive = encodeProfileArchive(profile);
    const archiveEntries = unzipSync(archive);
    expect(Object.values(archiveEntries).some((entry) => Buffer.from(entry).includes(Buffer.from(fakeCredential)))).toBe(false);
    expect(strFromU8(archiveEntries["manifest.json"])).not.toContain(fakeCredential);

    const imported = await decodeProfileArchive(archive);
    await applyProfile(imported, { openCode: deviceB.openCode, openChamber: deviceB.openChamber }, deviceB.store, {
      sections: ["configuration", "skills", "agents", "commands", "settings", "themes"],
    });

    const restoredConfig = await readFile(join(deviceB.openCode, "opencode.json"), "utf8");
    expect(restoredConfig).toContain("mcp.example.test/docs");
    expect(restoredConfig).toContain("demo");
    expect(restoredConfig).not.toContain(fakeCredential);
    expect(await readFile(join(deviceB.openCode, "skills", "supporting.md"), "utf8")).toBe("Reference material.\n");
    expect(await readFile(join(deviceB.openCode, "agents", "reviewer.md"), "utf8")).toBe("# Reviewer agent\n");
    expect(await readFile(join(deviceB.openCode, "AGENTS.md"), "utf8")).toBe("# Shared guidance\n");
    expect(await readFile(join(deviceB.openCode, "commands", "review.md"), "utf8")).toBe("# Review command\n");
    expect(await readFile(join(deviceB.openChamber, "settings.json"), "utf8")).toContain("night");
    expect(await readFile(join(deviceB.openChamber, "preferences.json"), "utf8")).toContain("compact");
    expect(await readFile(join(deviceB.openChamber, "themes", "night.json"), "utf8")).toContain("Night");
    expect(await readFile(join(deviceB.openCode, "unrelated.txt"), "utf8")).toBe("Device B only\n");
  });

  it("selectively restores Skills and the configuration file containing MCP while preserving settings and themes", async () => {
    const deviceA = await makeDevice("selective-a");
    const deviceB = await makeDevice("selective-b");
    await seedDeviceA(deviceA);
    await writeFile(join(deviceB.openChamber, "settings.json"), "{\"theme\":\"device-b\"}\n");
    await writeFile(join(deviceB.openChamber, "themes", "current.json"), "{\"name\":\"Device B theme\"}\n");
    const imported = await decodeProfileArchive(encodeProfileArchive(await capture(deviceA)));

    await applyProfile(imported, { openCode: deviceB.openCode, openChamber: deviceB.openChamber }, deviceB.store, { sections: ["skills", "configuration"] });

    expect(await readFile(join(deviceB.openCode, "skills", "review.md"), "utf8")).toContain("Review skill");
    expect(await readFile(join(deviceB.openCode, "opencode.json"), "utf8")).toContain("mcp.example.test/search");
    expect(await readFile(join(deviceB.openChamber, "settings.json"), "utf8")).toBe("{\"theme\":\"device-b\"}\n");
    expect(await readFile(join(deviceB.openChamber, "themes", "current.json"), "utf8")).toBe("{\"name\":\"Device B theme\"}\n");
  });

  it("transfers a later full snapshot as an update, while preserving unrelated Device B files", async () => {
    const deviceA = await makeDevice("incremental-a");
    const deviceB = await makeDevice("incremental-b");
    await seedDeviceA(deviceA);
    const initial = await capture(deviceA);
    await transfer(initial, ["configuration", "skills", "agents", "commands", "settings", "themes"], deviceB);

    await writeFile(join(deviceA.openCode, "skills", "new.md"), "# New skill\n");
    const config = JSON.parse(await readFile(join(deviceA.openCode, "opencode.json"), "utf8")) as { mcp: { servers: Record<string, unknown> } };
    config.mcp.servers.extra = { type: "remote", url: "https://mcp.example.test/extra" };
    await writeFile(join(deviceA.openCode, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`);
    const updated = await capture(deviceA, initial);
    await transfer(updated, ["configuration", "skills", "agents", "commands", "settings", "themes"], deviceB, {
      "configuration:opencode/opencode.json": "replace",
    });

    expect(await readFile(join(deviceB.openCode, "skills", "new.md"), "utf8")).toBe("# New skill\n");
    expect(await readFile(join(deviceB.openCode, "opencode.json"), "utf8")).toContain("mcp.example.test/extra");
  });
});
