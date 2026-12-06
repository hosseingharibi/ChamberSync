import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { decodeProfileArchive, encodeProfileArchive } from "@/lib/archive";
import { hashContent, isSafeRelativePath, type ProfileDocument } from "@/lib/profile";

const makeProfile = (): ProfileDocument => {
  const content = "# Skill\nKeep this tree intact.\n";
  return {
    schemaVersion: 1,
    metadata: {
      id: "profile-portable",
      name: "Portable",
      description: "Test profile",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      profileVersion: 1,
      sourceDevice: { id: "device-test", name: "Test machine", os: "linux", arch: "x64" },
      compatibleOpenChamber: ">=2.0.0",
    },
    resources: [{
      section: "skills",
      path: "opencode/skills/review/SKILL.md",
      encoding: "utf8",
      content,
      size: Buffer.byteLength(content),
      sha256: hashContent(content),
    }],
  };
};

describe("portable profile archive", () => {
  it("round-trips UTF-8 resources and profile metadata", async () => {
    const profile = makeProfile();
    expect(await decodeProfileArchive(encodeProfileArchive(profile))).toEqual(profile);
  });

  it("rejects modified payloads when checksums do not match", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    const target = "payload/skills/opencode/skills/review/SKILL.md";
    files[target] = strToU8(strFromU8(files[target]).replace("intact", "changed"));
    const archive = zipSync(files);
    await expect(decodeProfileArchive(archive)).rejects.toThrow();
  });

  it("rejects traversal and absolute archive paths", () => {
    expect(isSafeRelativePath("skills/review/SKILL.md")).toBe(true);
    expect(isSafeRelativePath("../outside")).toBe(false);
    expect(isSafeRelativePath("/etc/passwd")).toBe(false);
    expect(isSafeRelativePath("skills\\..\\outside")).toBe(false);
    expect(isSafeRelativePath("file.json:stream")).toBe(false);
    expect(isSafeRelativePath("CON.txt")).toBe(false);
    expect(isSafeRelativePath("trailing-dot./file.md")).toBe(false);
  });

  it("rejects traversal names before decompressing archive contents", async () => {
    const unsafe = zipSync({ "../escape.txt": strToU8("not extracted") });
    await expect(decodeProfileArchive(unsafe)).rejects.toThrow(/unsafe|traversal|path/i);
  });

  it("strips credentials from untrusted profile resources before returning them", async () => {
    const profile = makeProfile();
    const content = JSON.stringify({ provider: { openrouter: { apiKey: "not-for-export" } } });
    profile.resources = [{
      section: "configuration", path: "opencode/opencode.json", encoding: "utf8", content,
      size: Buffer.byteLength(content), sha256: hashContent(content),
    }];
    const restored = await decodeProfileArchive(encodeProfileArchive(profile));
    expect(restored.resources[0]?.content).not.toContain("not-for-export");
  });
});
