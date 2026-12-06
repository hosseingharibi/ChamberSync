import { lstat, readFile } from "node:fs/promises";
import { collectOpenChamberResources, getOpenChamberPaths } from "@/lib/openchamber";
import { countPendingChanges } from "@/lib/pending-changes";
import { getProfileStore } from "@/lib/storage";
import { errorResponse, requireLocalRequest } from "@/lib/http";

export const runtime = "nodejs";

async function isDirectory(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

async function openChamberVersion(): Promise<string> {
  if (process.env.OPENCHAMBER_VERSION) return process.env.OPENCHAMBER_VERSION;
  if (process.platform !== "linux") return "Not detected";
  try {
    const status = await readFile("/var/lib/dpkg/status", "utf8");
    const stanza = status.split("\n\n").find((entry) => /^Package: openchamber$/m.test(entry));
    return stanza?.match(/^Version: (.+)$/m)?.[1] ?? "Not detected";
  } catch {
    return "Not detected";
  }
}

function capabilitySummary() {
  return {
    configuration: { status: "supported", description: "OpenCode JSON config and OpenChamber preferences" },
    mcp: { status: "supported", description: "Stored in OpenCode configuration; local command servers require explicit restore consent" },
    providers: { status: "supported", description: "Provider/model settings are included from OpenCode config; credentials are excluded" },
    skills: { status: "supported", description: "Personal skill directories and supporting files" },
    agents: { status: "supported", description: "Personal agent definitions" },
    commands: { status: "supported", description: "Personal command definitions" },
    settings: { status: "supported", description: "Portable OpenChamber settings and routing preferences" },
    themes: { status: "supported", description: "Custom theme files and supported local assets" },
    sessions: { status: "unsupported", description: "OpenChamber stores chats as folder/session state; safe cross-version migration schema is not documented" },
    plugins: { status: "unsupported", description: "Executable plugin sources are not installed or synchronized automatically" },
  } as const;
}

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    const paths = getOpenChamberPaths();
    const store = getProfileStore();
    const [profiles, device, history, backups, openCodeFound, openChamberFound, version, currentResources] = await Promise.all([
      store.listProfiles(), store.getDevice(), store.listActivity(), store.listBackups(),
      isDirectory(paths.openCode), isDirectory(paths.openChamber), openChamberVersion(), collectOpenChamberResources(paths),
    ]);
    return Response.json({
      appVersion: "0.1.0",
      openChamberVersion: version,
      integrationDetected: openCodeFound || openChamberFound,
      device,
      profiles: profiles.map((profile) => ({
        metadata: profile.metadata,
        resourceCount: profile.resources.length,
        sectionCounts: Object.fromEntries([...new Set(profile.resources.map((item) => item.section))].map((section) => [section, profile.resources.filter((item) => item.section === section).length])),
      })),
      lastSync: history.find((activity) => activity.type === "profile-synced")?.createdAt ?? null,
      pendingChanges: countPendingChanges(profiles, currentResources, device.id),
      backupCount: backups.length,
      recentActivity: history.slice(0, 5),
      capabilities: capabilitySummary(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
