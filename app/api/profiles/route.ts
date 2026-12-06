import { createProfileFromResources } from "@/lib/openchamber";
import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getOpenChamberPaths, collectOpenChamberResources } from "@/lib/openchamber";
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
    const store = getProfileStore();
    const resources = await collectOpenChamberResources(getOpenChamberPaths());
    const device = await store.getDevice();
    const profile = createProfileFromResources(resources, device, { name: body.name, description: typeof body.description === "string" ? body.description : "" });
    await store.create(profile);
    await store.recordActivity({ type: "profile-created", profileId: profile.metadata.id, profileName: profile.metadata.name, detail: "Created from this device's portable OpenChamber configuration.", changeCount: resources.length });
    return Response.json(profile, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
