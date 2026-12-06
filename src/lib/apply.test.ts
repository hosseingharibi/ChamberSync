import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyProfile, previewProfileApply, type ApplyFileOperations } from "@/lib/apply";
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
    const applied = await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["configuration"],
      decisions: { "configuration:opencode/opencode.json": "replace" },
    });
    expect(applied.transactionBackupId).toMatch(/^apply-/);
    const transaction = await paths.store.readApplyTransactionBackup(applied.transactionBackupId!);
    expect(Buffer.from(transaction.files[0]!.content!, "base64").toString()).toContain("local-secret");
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

  it("keeps an existing conflicting resource when the explicit keep decision is selected", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "agents", "review.md");
    await mkdir(join(paths.openCode, "agents"));
    await writeFile(target, "# Device B version\n");
    const profile = makeProfile([textResource("agents", "opencode/agents/review.md", "# Device A version\n")]);

    const result = await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"], decisions: { "agents:opencode/agents/review.md": "keep" },
    });

    expect(result).toEqual({ applied: 0, skipped: 1 });
    expect(await readFile(target, "utf8")).toBe("# Device B version\n");
    expect(await paths.store.listBackups()).toHaveLength(0);
  });

  it("does not recreate a target deleted after planning", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "agents", "review.md");
    await mkdir(join(paths.openCode, "agents"));
    await writeFile(target, "# Device B version\n");
    const profile = makeProfile([textResource("agents", "opencode/agents/review.md", "# Device A version\n")]);
    const createBackup = paths.store.createApplyTransactionBackup.bind(paths.store);
    paths.store.createApplyTransactionBackup = async (files, reason) => {
      const backup = await createBackup(files, reason);
      await rm(target);
      return backup;
    };

    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"], decisions: { "agents:opencode/agents/review.md": "replace" },
    })).rejects.toThrow(/changed during restore preview/i);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("serializes concurrent applies to the same configuration roots", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "agents", "review.md");
    await mkdir(join(paths.openCode, "agents"));
    await writeFile(target, "# original\n");
    const firstProfile = makeProfile([textResource("agents", "opencode/agents/review.md", "# first\n")]);
    const secondProfile = makeProfile([textResource("agents", "opencode/agents/review.md", "# second\n")]);
    let announceFirstWrite!: () => void;
    let releaseFirstWrite!: () => void;
    const firstWriteStarted = new Promise<void>((resolveStarted) => { announceFirstWrite = resolveStarted; });
    const firstWriteGate = new Promise<void>((resolveGate) => { releaseFirstWrite = resolveGate; });
    let secondWriteReached = false;
    const firstOperations: ApplyFileOperations = {
      writeAtomically: async (path, bytes, mode) => {
        announceFirstWrite();
        await firstWriteGate;
        await writeFile(path, bytes, { mode });
      },
      remove: (path) => rm(path, { force: true }),
    };
    const secondOperations: ApplyFileOperations = {
      writeAtomically: async (path, bytes, mode) => {
        secondWriteReached = true;
        await writeFile(path, bytes, { mode });
      },
      remove: (path) => rm(path, { force: true }),
    };
    const first = applyProfile(firstProfile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"], decisions: { "agents:opencode/agents/review.md": "replace" },
    }, firstOperations);
    await firstWriteStarted;
    const second = applyProfile(secondProfile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"], decisions: { "agents:opencode/agents/review.md": "replace" },
    }, secondOperations);
    await new Promise((resolveTick) => setTimeout(resolveTick, 10));
    expect(secondWriteReached).toBe(false);

    releaseFirstWrite();
    await Promise.all([first, second]);
    expect(secondWriteReached).toBe(true);
    expect(await readFile(target, "utf8")).toBe("# second\n");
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

  it("aborts before changing configuration when exact backup creation fails", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "agents", "review.md");
    const profile = makeProfile([textResource("agents", "opencode/agents/review.md", "# Imported\n")]);
    paths.store.createApplyTransactionBackup = async () => { throw new Error("backup integrity verification failed"); };

    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["agents"] }))
      .rejects.toThrow(/backup integrity/i);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves existing configuration when the first resource write fails", async () => {
    const paths = await setup();
    const target = join(paths.openCode, "agents", "review.md");
    await mkdir(join(paths.openCode, "agents"));
    await writeFile(target, "# original\n");
    const profile = makeProfile([textResource("agents", "opencode/agents/review.md", "# imported\n")]);
    const operations: ApplyFileOperations = {
      writeAtomically: async () => { throw new Error("injected first write failure"); },
      remove: (path) => rm(path, { force: true }),
    };

    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"], decisions: { "agents:opencode/agents/review.md": "replace" },
    }, operations)).rejects.toThrow(/All completed file changes were rolled back/i);
    expect(await readFile(target, "utf8")).toBe("# original\n");
  });

  it("rolls back resources already applied when a later write fails and preserves unrelated files", async () => {
    const paths = await setup();
    const first = join(paths.openCode, "agents", "a.md");
    const second = join(paths.openCode, "agents", "b.md");
    const third = join(paths.openCode, "agents", "c.md");
    const fourth = join(paths.openCode, "agents", "d.md");
    const unrelated = join(paths.openCode, "unrelated.txt");
    await mkdir(join(paths.openCode, "agents"));
    await Promise.all([
      writeFile(first, "# old A\n"), writeFile(second, "# old B\n"),
      writeFile(third, "# old C\n"), writeFile(fourth, "# old D\n"), writeFile(unrelated, "untouched\n"),
    ]);
    const resources = [
      textResource("agents", "opencode/agents/a.md", "# new A\n"),
      textResource("agents", "opencode/agents/b.md", "# new B\n"),
      textResource("agents", "opencode/agents/c.md", "# new C\n"),
      textResource("agents", "opencode/agents/d.md", "# new D\n"),
    ];
    const profile = makeProfile(resources);
    let writes = 0;
    const operations: ApplyFileOperations = {
      writeAtomically: async (path, bytes, mode) => {
        writes += 1;
        if (writes === 3) throw new Error("injected third write failure");
        const temporary = `${path}.test-tmp`;
        await writeFile(temporary, bytes, { mode });
        await rename(temporary, path);
      },
      remove: (path) => rm(path, { force: true }),
    };

    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
      sections: ["agents"],
      decisions: {
        "agents:opencode/agents/a.md": "replace",
        "agents:opencode/agents/b.md": "replace",
        "agents:opencode/agents/c.md": "replace",
        "agents:opencode/agents/d.md": "replace",
      },
    }, operations)).rejects.toThrow(/All completed file changes were rolled back/i);

    expect(await readFile(first, "utf8")).toBe("# old A\n");
    expect(await readFile(second, "utf8")).toBe("# old B\n");
    expect(await readFile(third, "utf8")).toBe("# old C\n");
    expect(await readFile(fourth, "utf8")).toBe("# old D\n");
    expect(await readFile(unrelated, "utf8")).toBe("untouched\n");
  });

  it("removes newly created resources when rolling back a later failed apply", async () => {
    const paths = await setup();
    const first = join(paths.openCode, "agents", "new-a.md");
    const second = join(paths.openCode, "agents", "new-b.md");
    const profile = makeProfile([
      textResource("agents", "opencode/agents/new-a.md", "# New A\n"),
      textResource("agents", "opencode/agents/new-b.md", "# New B\n"),
    ]);
    let writes = 0;
    const operations: ApplyFileOperations = {
      writeAtomically: async (path, bytes, mode) => {
        writes += 1;
        if (writes === 2) throw new Error("injected second write failure");
        const temporary = `${path}.test-tmp`;
        await writeFile(temporary, bytes, { mode });
        await rename(temporary, path);
      },
      remove: (path) => rm(path, { force: true }),
    };

    await expect(applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, { sections: ["agents"] }, operations))
      .rejects.toThrow(/All completed file changes were rolled back/i);
    await expect(readFile(first)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(second)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports rollback failures and leaves an exact verified backup available", async () => {
    const paths = await setup();
    const first = join(paths.openCode, "agents", "a.md");
    const second = join(paths.openCode, "agents", "b.md");
    await mkdir(join(paths.openCode, "agents"));
    await Promise.all([writeFile(first, "# old A\n"), writeFile(second, "# old B\n")]);
    const profile = makeProfile([
      textResource("agents", "opencode/agents/a.md", "# new A\n"),
      textResource("agents", "opencode/agents/b.md", "# new B\n"),
    ]);
    let writes = 0;
    const operations: ApplyFileOperations = {
      writeAtomically: async (path, bytes, mode) => {
        writes += 1;
        if (writes === 2 || writes === 3) throw new Error("injected apply/rollback failure");
        const temporary = `${path}.test-tmp`;
        await writeFile(temporary, bytes, { mode });
        await rename(temporary, path);
      },
      remove: (path) => rm(path, { force: true }),
    };

    let message = "";
    try {
      await applyProfile(profile, { openCode: paths.openCode, openChamber: paths.openChamber }, paths.store, {
        sections: ["agents"],
        decisions: { "agents:opencode/agents/a.md": "replace", "agents:opencode/agents/b.md": "replace" },
      }, operations);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }

    expect(message).toMatch(/Rollback failed for: opencode\/agents\/a\.md/);
    const backupId = message.match(/exact transaction backup (apply-[\w-]+)/)?.[1];
    expect(backupId).toBeTruthy();
    const backup = await paths.store.readApplyTransactionBackup(backupId!);
    expect(Buffer.from(backup.files[0]!.content!, "base64").toString()).toBe("# old A\n");
  });
});
