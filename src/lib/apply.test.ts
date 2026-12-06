import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyProfile, previewProfileApply } from "@/lib/apply";
import { ProfileStore } from "@/lib/storage";
import { hashContent, type ProfileDocument } from "@/lib/profile";

const roots: string[] = [];

async function setup(): Promise<{ root: string; openCode: string; openChamber: string; store: ProfileStore }> {
  const root = await mkdtemp(join(tmpdir(), "chambersync-apply-"));
  roots.push(root);
  const openCode = join(root, "opencode");
  const openChamber = join(root, "openchamber");
  await mkdir(openCode);
  await mkdir(openChamber);
  return { root, openCode, openChamber, store: new ProfileStore(join(root, "data")) };
}

function makeProfile(resources: ProfileDocument["resources"]): ProfileDocument {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    metadata: {
      id: "profile-apply",
      name: "Imported",
      description: "",
      createdAt: now,
      updatedAt: now,
      profileVersion: 1,
      sourceDevice: { id: "device-a", name: "Device A", os: "linux", arch: "x64" },
      compatibleOpenChamber: ">=2.0.0",
    },
    resources,
  };
}

function jsonResource(path: string, value: unknown): ProfileDocument["resources"][number] {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  return { section: "configuration", path, encoding: "utf8", content, size: Buffer.byteLength(content), sha256: hashContent(content) };
}

function textResource(section: "agents" | "themes", path: string, content: string): ProfileDocument["resources"][number] {
  return { section, path, encoding: "utf8", content, size: Buffer.byteLength(content), sha256: hashContent(content) };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("profile restore", () => {
  it("requires explicit conflict handling and keeps existing private values on replace", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "opencode.json");
    await writeFile(target, JSON.stringify({ provider: { openrouter: { apiKey: "local-secret" } }, mcp: { servers: { old: true } } }));
    const profile = makeProfile([jsonResource("opencode/opencode.json", { provider: { openrouter: { name: "OpenRouter" } }, default_agent: "reviewer" })]);
    const preview = await previewProfileApply(profile, { openCode: paths.openCode, openChamber: paths.openChamber });
    expect(preview.conflicts).toHaveLength(1);
    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["configuration"] })).rejects.toThrow(/conflict/i);
    await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["configuration"],
      decisions: { "configuration:opencode/opencode.json": "replace" },
    });
    const restored = await readFile(target, "utf8");
    expect(restored).toContain("local-secret");
    expect(restored).toContain("reviewer");
    expect((await paths.store.listBackups()).length).toBe(1);
  });

  it("does not create or modify anything until conflicts are explicitly resolved", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "opencode.json");
    await writeFile(target, "{\"default_agent\":\"existing\"}");
    const profile = makeProfile([jsonResource("opencode/opencode.json", { default_agent: "imported" })]);
    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["configuration"] })).rejects.toThrow();
    expect(await readFile(target, "utf8")).toContain("existing");
  });

  it("flags command-backed MCP configuration and requires separate consent before applying it", async () => {
    const paths = await setup();
    const profile = makeProfile([jsonResource("opencode/opencode.json", {
      mcp: { servers: { helper: { type: "local", command: ["untrusted-tool"] } } },
    })]);
    const preview = await previewProfileApply(profile, { openCode: paths.openCode, openChamber: paths.openChamber });
    expect(preview.risks).toContainEqual(expect.objectContaining({ kind: "local-command" }));
    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["configuration"] })).rejects.toThrow(/explicitly allow/i);
    await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["configuration"],
      allowExecutableConfiguration: true,
    });
    expect(await readFile(join(paths.openCode, "opencode.json"), "utf8")).toContain("untrusted-tool");
  });

  it("restores agents and themes under their canonical application subdirectories", async () => {
    const paths = await setup();
    const profile = makeProfile([
      textResource("agents", "opencode/agents/review.md", "# Review\n"),
      textResource("themes", "openchamber/themes/soft.json", "{\"name\":\"Soft\"}\n"),
    ]);

    await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["agents", "themes"] });

    expect(await readFile(join(paths.openCode, "agents", "review.md"), "utf8")).toBe("# Review\n");
    expect(await readFile(join(paths.openChamber, "themes", "soft.json"), "utf8")).toBe("{\"name\":\"Soft\"}\n");
  });

  it("previews and restores profile resources when both optional configuration roots are absent", async () => {
    const paths = await setup();
    await rm(paths.openCode, { recursive: true, force: true });
    await rm(paths.openChamber, { recursive: true, force: true });
    const profile = makeProfile([
      jsonResource("opencode/opencode.json", { model: "openai/gpt-4.1" }),
      { section: "settings", path: "openchamber/settings.json", encoding: "utf8", content: "{}\n", size: 3, sha256: hashContent("{}\n") },
    ]);

    const preview = await previewProfileApply(profile, { openCode: paths.openCode, openChamber: paths.openChamber });
    expect(preview.items.every((item) => item.status === "added")).toBe(true);
    await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["configuration", "settings"],
    });

    expect(await readFile(join(paths.openCode, "opencode.json"), "utf8")).toContain("gpt-4.1");
    expect(await readFile(join(paths.openChamber, "settings.json"), "utf8")).toBe("{}\n");
  });
});
