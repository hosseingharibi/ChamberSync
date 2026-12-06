import { describe, expect, it } from "vitest";
import { hashContent, type ProfileDocument, type ProfileResource } from "@/lib/profile";
import { countPendingChanges } from "@/lib/pending-changes";

function resource(path: string, content: string): ProfileResource {
  return { section: "configuration", path, encoding: "utf8", content, size: Buffer.byteLength(content), sha256: hashContent(content) };
}

function profile(id: string, resources: ProfileResource[], deviceId = "device-local"): ProfileDocument {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    schemaVersion: 1,
    metadata: {
      id,
      name: id,
      description: "",
      createdAt: now,
      updatedAt: now,
      profileVersion: 1,
      sourceDevice: { id: deviceId, name: id, os: "linux", arch: "x64" },
      compatibleOpenChamber: ">=2.0.0",
    },
    resources,
  };
}

describe("pending profile changes", () => {
  it("counts live adds, edits, and removals for profiles captured on this device only", () => {
    const captured = profile("local", [resource("opencode/opencode.json", "old"), resource("openchamber/settings.json", "removed")]);
    const imported = profile("remote", [resource("openchamber/settings.json", "remote snapshot")], "device-remote");
    const current = [resource("opencode/opencode.json", "new"), resource("opencode/config.json", "added")];

    expect(countPendingChanges([captured, imported], current, "device-local")).toBe(3);
  });

  it("returns zero when the local profiles match the current configuration or none belong to this device", () => {
    const local = profile("local", [resource("opencode/opencode.json", "same")]);
    const imported = { ...local, metadata: { ...local.metadata, sourceDevice: { ...local.metadata.sourceDevice, id: "remote-device" } } };

    expect(countPendingChanges([local], [resource("opencode/opencode.json", "same")], "device-local")).toBe(0);
    expect(countPendingChanges([imported], [resource("opencode/opencode.json", "changed")], "device-local")).toBe(0);
  });
});
