import { describe, expect, it } from "vitest";
import {
  diffResources,
  hashContent,
  sanitizeConfiguration,
  sanitizeText,
  validateProfile,
  type ProfileDocument,
  type ProfileResource,
} from "@/lib/profile";

const resource = (path: string, content: string, section: ProfileResource["section"] = "configuration"): ProfileResource => ({
  path,
  section,
  encoding: "utf8",
  content,
  size: Buffer.byteLength(content),
  sha256: hashContent(content),
});

const profile: ProfileDocument = {
  schemaVersion: 1,
  metadata: {
    id: "profile-1",
    name: "Personal",
    description: "My setup",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    profileVersion: 1,
    sourceDevice: { id: "device-1", name: "Laptop", os: "linux", arch: "x64" },
    compatibleOpenChamber: ">=2.0.0",
  },
  resources: [resource("opencode/opencode.json", "{}")],
};

describe("profile domain", () => {
  it("validates a versioned profile and rejects unsafe resource paths", () => {
    expect(validateProfile(profile)).toEqual({ valid: true, issues: [] });
    const unsafe = { ...profile, resources: [resource("../outside.json", "{} ")] };
    expect(validateProfile(unsafe).valid).toBe(false);
  });

  it("rejects executable CSS resources from custom theme directories", () => {
    const unsafeTheme = { ...profile, resources: [resource("openchamber/themes/custom.css", "body { color: red; }", "themes")] };
    expect(validateProfile(unsafeTheme).valid).toBe(false);
  });

  it("filters credentials and machine-only values from configuration", () => {
    const clean = sanitizeConfiguration({
      provider: { openrouter: { name: "OpenRouter", apiKey: "sk-secret" } },
      mcp: { servers: { local: { command: "tool", env: { API_TOKEN: "private", LANG: "en" } } } },
      lastDirectory: "/home/person/private-project",
      defaultModel: "openrouter/model",
    });
    expect(clean).toEqual({
      provider: { openrouter: { name: "OpenRouter" } },
      mcp: { servers: { local: { command: "tool" } } },
      defaultModel: "openrouter/model",
    });
  });

  it("redacts PEM private keys and common provider tokens in text", () => {
    const token = ["sk", "test-token-placeholder-123456"].join("-");
    const privateKeyStart = ["-----BEGIN ", "PRIVATE KEY-----"].join("");
    const text = `${privateKeyStart}\nprivate-material\n-----END PRIVATE KEY-----\nOPENROUTER_API_KEY=${token}\n`;
    const sanitized = sanitizeText(text);
    expect(sanitized).not.toContain("private-material");
    expect(sanitized).not.toContain(token);
  });

  it("detects added, modified, and deleted resources by stable identity", () => {
    const changes = diffResources(
      [resource("opencode/agents/reviewer.md", "old", "agents"), resource("opencode/commands/deploy.md", "removed", "commands")],
      [resource("opencode/agents/reviewer.md", "new", "agents"), resource("opencode/skills/check/SKILL.md", "added", "skills")],
    );
    expect(changes.map(({ kind, resource: item }) => `${kind}:${item.path}`).sort()).toEqual([
      "added:opencode/skills/check/SKILL.md",
      "deleted:opencode/commands/deploy.md",
      "modified:opencode/agents/reviewer.md",
    ]);
  });
});
