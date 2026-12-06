import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectOpenChamberResources, collectOpenChamberResourcesWithReport, createProfileFromResources, getOpenChamberPaths } from "@/lib/openchamber";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "chambersync-test-"));
  temporaryDirectories.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("OpenChamber file integration", () => {
  it("discovers actual OpenCode/OpenChamber portable files without credentials or symlinks", async () => {
    const fakeProviderKey = `SKENC${"0603491504081817114a26382e23297e7574797a7470647c7e6266757966737167"}`;
    const base = await temporaryDirectory();
    const openCode = join(base, "opencode");
    const openChamber = join(base, "openchamber");
    await mkdir(join(openCode, "skills", "review"), { recursive: true });
    await mkdir(join(openCode, "agents"), { recursive: true });
    await mkdir(openChamber, { recursive: true });
    await mkdir(join(openChamber, "themes"), { recursive: true });
    await writeFile(join(openCode, "opencode.json"), JSON.stringify({
      provider: { openrouter: { name: "OpenRouter", apiKey: fakeProviderKey } },
      mcp: { servers: { local: { command: "mcp", env: { API_TOKEN: "sensitive-value" } } } },
    }));
    await writeFile(join(openCode, "skills", "review", "SKILL.md"), "# Review skill\nUse safe practices.\n");
    await writeFile(join(openCode, "agents", "reviewer.md"), "# Reviewer\n");
    await writeFile(join(openCode, "auth.json"), JSON.stringify({ token: "private" }));
    await writeFile(join(openChamber, "settings.json"), JSON.stringify({ themeVariant: "dark", lastDirectory: "/home/unsafe" }));
    await writeFile(join(openChamber, "themes", "custom.css"), "body { color: red; }");
    await writeFile(join(openChamber, "themes", "logo.png"), Buffer.from([1, 2, 3]));
    await symlink(join(openCode, "auth.json"), join(openCode, "skills", "review", "linked-auth.json"));

    const resources = await collectOpenChamberResources({ openCode, openChamber });
    const config = resources.find((item) => item.path === "opencode/opencode.json");
    const settings = resources.find((item) => item.path === "openchamber/settings.json");
    expect(config?.content).not.toContain(fakeProviderKey);
    expect(config?.content).not.toContain("sensitive-value");
    expect(settings?.content).not.toContain("/home/unsafe");
    expect(resources.map((item) => item.path)).toContain("opencode/skills/review/SKILL.md");
    expect(resources.map((item) => item.path)).not.toContain("opencode/auth.json");
    expect(resources.map((item) => item.path)).not.toContain("opencode/skills/review/linked-auth.json");
    expect(resources.map((item) => item.path)).not.toContain("openchamber/themes/custom.css");
    expect(resources.map((item) => item.path)).toContain("openchamber/themes/logo.png");
  });

  it("uses portable environment overrides for platform-specific data locations", () => {
    const paths = getOpenChamberPaths({
      HOME: "/home/example",
      XDG_CONFIG_HOME: "/portable/config",
      CHAMBERSYNC_OPENCHAMBER_DIR: "/portable/openchamber",
      CHAMBERSYNC_OPENCODE_DIR: "/portable/opencode",
    });
    expect(paths).toEqual({ openCode: "/portable/opencode", openChamber: "/portable/openchamber" });
  });

  it("stores only portable device identity fields in profile source metadata", () => {
    const device = { id: "device-local", name: "Local", os: "linux", arch: "x64", createdAt: "2026-01-01T00:00:00.000Z" };
    const profile = createProfileFromResources([], device, { name: "Local profile" });

    expect(profile.metadata.sourceDevice).toEqual({ id: "device-local", name: "Local", os: process.platform, arch: process.arch });
  });

  it("refuses a symlinked configuration root", async () => {
    const base = await temporaryDirectory();
    const realOpenCode = join(base, "real-opencode");
    const openChamber = join(base, "openchamber");
    await mkdir(realOpenCode);
    await mkdir(openChamber);
    await writeFile(join(realOpenCode, "opencode.json"), "{}");
    const linkedOpenCode = join(base, "linked-opencode");
    await symlink(realOpenCode, linkedOpenCode);
    expect(await collectOpenChamberResources({ openCode: linkedOpenCode, openChamber })).toEqual([]);
  });

  it("reports collection outcomes and does not silently omit malformed supported files", async () => {
    const base = await temporaryDirectory();
    const openCode = join(base, "opencode");
    const openChamber = join(base, "openchamber");
    await mkdir(join(openCode, "skills", "sample"), { recursive: true });
    await mkdir(openChamber, { recursive: true });
    await writeFile(join(openCode, "skills", "sample", "SKILL.md"), "# ok\n");
    await writeFile(join(openCode, "skills", "sample", "broken.json"), "{ invalid json");
    await writeFile(join(openCode, "skills", "sample", "image.bmp"), "unsupported");

    const report = await collectOpenChamberResourcesWithReport({ openCode, openChamber });
    expect(report.outcomes).toContainEqual(expect.objectContaining({ path: "opencode/skills/sample/SKILL.md", status: "collected" }));
    expect(report.outcomes).toContainEqual(expect.objectContaining({ path: "opencode/skills/sample/broken.json", status: "failed" }));
    expect(report.outcomes).toContainEqual(expect.objectContaining({ path: "opencode/skills/sample/image.bmp", status: "unsupported" }));
    expect(report.resources.map((resource) => resource.path)).not.toContain("opencode/skills/sample/broken.json");
  });
});
