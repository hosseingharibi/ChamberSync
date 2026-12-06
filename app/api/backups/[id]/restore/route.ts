import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const body = await readJsonBody(request);
    if (!isRecord(body) || body.confirm !== true) return Response.json({ error: "Explicit confirmation is required to restore a backup." }, { status: 422 });
    const { id } = await context.params;
    const profile = await getProfileStore().restoreBackup(id);
    await getProfileStore().recordActivity({ type: "profile-updated", profileId: profile.metadata.id, profileName: profile.metadata.name, detail: "Restored a verified profile backup.", changeCount: profile.resources.length });
    return Response.json(profile);
  } catch (error) {
    return errorResponse(error);
  }
}
