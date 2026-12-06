import { diffResources } from "@/lib/profile";
import { collectOpenChamberResourcesWithReport, getOpenChamberPaths } from "@/lib/openchamber";
import { errorResponse, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const store = getProfileStore();
    const current = await store.get(id);
    if (!current) return Response.json({ error: "Profile not found." }, { status: 404 });
    const collection = await collectOpenChamberResourcesWithReport(getOpenChamberPaths());
    const incomplete = collection.outcomes.filter((item) => !["collected", "skipped"].includes(item.status));
    if (collection.truncated) incomplete.push({ path: "(collection scan)", status: "failed", reason: "The 10,000-item outcome limit was reached; remaining paths were not inspected." });
    if (incomplete.length) {
      return Response.json({ error: "Sync was not applied because some resources could not be collected safely.", collection: incomplete }, { status: 409 });
    }
    const resources = collection.resources;
    const changes = diffResources(current.resources, resources);
    if (!changes.length) return Response.json({ changes: [], profile: current, unchanged: true });
    const device = await store.getDevice();
    const updated = await store.update({
      ...current,
      metadata: { ...current.metadata, sourceDevice: device, updatedAt: new Date().toISOString(), profileVersion: current.metadata.profileVersion + 1 },
      resources,
    });
    await store.recordActivity({ type: "profile-synced", profileId: id, profileName: updated.metadata.name, detail: `Captured ${changes.length} local configuration change${changes.length === 1 ? "" : "s"}.`, changeCount: changes.length });
    return Response.json({ changes, profile: updated, unchanged: false });
  } catch (error) {
    return errorResponse(error);
  }
}
