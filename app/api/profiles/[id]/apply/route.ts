import { applyProfile, type ApplyDecision } from "@/lib/apply";
import { getOpenChamberPaths } from "@/lib/openchamber";
import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";
import type { ProfileSection } from "@/lib/profile";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };
const allowedSections = new Set<ProfileSection>(["configuration", "mcp", "skills", "settings", "themes", "providers", "agents", "commands", "plugins", "sessions"]);

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const body = await readJsonBody(request);
    if (!isRecord(body) || body.confirm !== true || !Array.isArray(body.sections)) {
      return Response.json({ error: "Explicit confirmation and selected sections are required." }, { status: 422 });
    }
    if (body.sections.some((section) => typeof section !== "string" || !allowedSections.has(section as ProfileSection))) {
      return Response.json({ error: "An import section is unsupported." }, { status: 422 });
    }
    const decisions: Record<string, ApplyDecision> = {};
    if (isRecord(body.decisions)) {
      for (const [key, value] of Object.entries(body.decisions)) {
        if (value !== "replace" && value !== "keep") return Response.json({ error: "An import conflict decision is invalid." }, { status: 422 });
        decisions[key] = value;
      }
    }
    const store = getProfileStore();
    const profile = await store.get(id);
    if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
    const result = await applyProfile(profile, getOpenChamberPaths(), store, {
      sections: body.sections as ProfileSection[],
      decisions,
      allowExecutableConfiguration: body.allowExecutableConfiguration === true,
    });
    await store.recordActivity({ type: "profile-applied", profileId: id, profileName: profile.metadata.name, detail: `Restored ${result.applied} resources; skipped ${result.skipped}.`, changeCount: result.applied });
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
