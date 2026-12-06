import { collectOpenChamberResourcesWithReport, createProfileFromResources, getOpenChamberPaths } from "@/lib/openchamber";
import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    return Response.json(await getProfileStore().listProfiles());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    const body = await readJsonBody(request);
    if (!isRecord(body) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) {
      return Response.json({ error: "A profile name between 1 and 120 characters is required." }, { status: 422 });
    }
    if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 1000)) {
      return Response.json({ error: "Profile description must be under 1000 characters." }, { status: 422 });
    }
    if (body.allowPartial !== undefined && typeof body.allowPartial !== "boolean") {
      return Response.json({ error: "allowPartial must be a boolean." }, { status: 422 });
    }
    const store = getProfileStore();
    const collection = await collectOpenChamberResourcesWithReport(getOpenChamberPaths());
    const incomplete = collection.outcomes.filter((item) => !["collected", "skipped"].includes(item.status));
    if (collection.truncated) incomplete.push({ path: "(collection scan)", status: "failed", reason: "The 10,000-item outcome limit was reached; remaining paths were not inspected." });
    if (incomplete.length && body.allowPartial !== true) {
      return Response.json({
        error: "Some resources could not be included. Review the per-resource collection report before creating a partial profile.",
        collection: incomplete,
      }, { status: 409 });
    }
    const resources = collection.resources;
    const device = await store.getDevice();
    const profile = createProfileFromResources(resources, device, { name: body.name, description: typeof body.description === "string" ? body.description : "" });
    await store.create(profile);
    await store.recordActivity({ type: "profile-created", profileId: profile.metadata.id, profileName: profile.metadata.name, detail: "Created from this device's portable OpenChamber configuration.", changeCount: resources.length });
    return Response.json({ ...profile, collectionOutcomes: collection.outcomes, collectionTruncated: collection.truncated }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
