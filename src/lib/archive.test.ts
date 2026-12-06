import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  it("rejects same-length UTF-8 payload tampering against the original manifest hash", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    const target = "payload/skills/opencode/skills/review/SKILL.md";
    const original = strFromU8(files[target]);
    const modified = original.replace("intact", "alterd");
    expect(Buffer.byteLength(modified)).toBe(Buffer.byteLength(original));
    files[target] = strToU8(modified);

    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/hash|integrity|checksum/i);
  });

  it("rejects binary payload modifications that preserve the file size", async () => {
    const profile = makeProfile();
    const binary = Buffer.from([0, 1, 2, 3]);
    profile.resources = [{
      section: "themes", path: "openchamber/themes/mark.png", encoding: "base64",
      content: binary.toString("base64"), size: binary.byteLength, sha256: hashContent(binary),
    }];
    const files = unzipSync(encodeProfileArchive(profile));
    files["payload/themes/openchamber/themes/mark.png"] = new Uint8Array([0, 1, 2, 4]);

    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/hash|integrity|checksum/i);
  });

  it("rejects a manifest that declares an incorrect resource hash", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { resources: Array<{ sha256: string }> };
    manifest.resources[0]!.sha256 = "0".repeat(64);
    files["manifest.json"] = strToU8(JSON.stringify(manifest));

    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/hash|integrity|checksum/i);
  });

  it("rejects an archive missing a manifest-declared resource", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    delete files["payload/skills/opencode/skills/review/SKILL.md"];
    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/missing/i);
  });

  it("rejects duplicate manifest resource paths", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { resources: unknown[] };
    manifest.resources.push(manifest.resources[0]);
    files["manifest.json"] = strToU8(JSON.stringify(manifest));
    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/duplicate|path/i);
  });

  it("rejects undeclared resource files", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    files["payload/skills/opencode/skills/extra/SKILL.md"] = strToU8("not declared");
    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/undeclared/i);
  });

  it("rejects duplicate ZIP entry paths before decoding the archive", async () => {
    const duplicate = Buffer.from(zipSync({ "first": strToU8("one"), "other": strToU8("two") }, { level: 0 }));
    const sourceName = Buffer.from("other");
    const replacement = Buffer.from("first");
    let offset = duplicate.indexOf(sourceName);
    while (offset >= 0) {
      replacement.copy(duplicate, offset);
      offset = duplicate.indexOf(sourceName, offset + sourceName.byteLength);
    }
    await expect(decodeProfileArchive(duplicate)).rejects.toThrow(/duplicate/i);
  });

  it("rejects invalid UTF-8 payloads even when their manifest hash is updated", async () => {
    const files = unzipSync(encodeProfileArchive(makeProfile()));
    const path = "payload/skills/opencode/skills/review/SKILL.md";
    const invalidUtf8 = new Uint8Array(files[path].byteLength).fill(0xff);
    files[path] = invalidUtf8;
    const manifest = JSON.parse(strFromU8(files["manifest.json"])) as { resources: Array<{ sha256: string; size: number }> };
    manifest.resources[0]!.sha256 = hashContent(invalidUtf8);
    manifest.resources[0]!.size = invalidUtf8.byteLength;
    files["manifest.json"] = strToU8(JSON.stringify(manifest));

    await expect(decodeProfileArchive(zipSync(files))).rejects.toThrow(/valid UTF-8/i);
  });

  it("rejects a corrupted compressed entry", async () => {
    const bytes = encodeProfileArchive(makeProfile());
    const corrupted = new Uint8Array(bytes);
    const view = new DataView(corrupted.buffer, corrupted.byteOffset, corrupted.byteLength);
    const targetName = strToU8("payload/skills/opencode/skills/review/SKILL.md");
    let found = false;
    for (let offset = 0; offset + 30 < corrupted.byteLength; offset += 1) {
      if (view.getUint32(offset, true) !== 0x04034b50) continue;
      const nameLength = view.getUint16(offset + 26, true);
      const extraLength = view.getUint16(offset + 28, true);
      const name = corrupted.subarray(offset + 30, offset + 30 + nameLength);
      if (Buffer.compare(Buffer.from(name), Buffer.from(targetName)) !== 0) continue;
      const dataOffset = offset + 30 + nameLength + extraLength;
      corrupted[dataOffset] = corrupted[dataOffset]! ^ 0xff;
      found = true;
      break;
    }
    expect(found).toBe(true);
    await expect(decodeProfileArchive(corrupted)).rejects.toThrow();
  });

  it("rejects malformed archive bytes and malformed manifest JSON safely", async () => {
    await expect(decodeProfileArchive(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
    await expect(decodeProfileArchive(zipSync({ "manifest.json": strToU8("{") }))).rejects.toThrow(/manifest/i);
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

    const root = await mkdtemp(join(tmpdir(), "chambersync-zip-path-"));
    try {
      await expect(readFile(join(root, "escape.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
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
