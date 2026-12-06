import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const profile = await getProfileStore().get(id);
    return profile ? Response.json(profile) : Response.json({ error: "Profile not found." }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const body = await readJsonBody(request);
    if (!isRecord(body)) return Response.json({ error: "Request body must be an object." }, { status: 422 });
    const store = getProfileStore();
    const current = await store.get(id);
    if (!current) return Response.json({ error: "Profile not found." }, { status: 404 });
    const name = body.name === undefined ? current.metadata.name : body.name;
    const description = body.description === undefined ? current.metadata.description : body.description;
    if (typeof name !== "string" || !name.trim() || name.length > 120 || typeof description !== "string" || description.length > 1000) {
      return Response.json({ error: "Profile metadata is invalid." }, { status: 422 });
    }
    const updated = await store.update({
      ...current,
      metadata: { ...current.metadata, name: name.trim(), description, updatedAt: new Date().toISOString(), profileVersion: current.metadata.profileVersion + 1 },
    });
    await store.recordActivity({ type: "profile-updated", profileId: id, profileName: updated.metadata.name, detail: "Updated profile metadata.", changeCount: 0 });
    return Response.json(updated);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const body = await readJsonBody(request);
    if (!isRecord(body) || body.confirm !== true) return Response.json({ error: "Explicit confirmation is required to delete a profile." }, { status: 422 });
    const store = getProfileStore();
    const current = await store.get(id);
    if (!current) return Response.json({ error: "Profile not found." }, { status: 404 });
    await store.delete(id);
    await store.recordActivity({ type: "profile-deleted", profileId: id, profileName: current.metadata.name, detail: "Deleted after creating an automatic backup.", changeCount: 0 });
    return Response.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
