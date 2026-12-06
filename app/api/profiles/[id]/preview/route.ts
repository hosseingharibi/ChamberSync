import { previewProfileApply } from "@/lib/apply";
import { getOpenChamberPaths } from "@/lib/openchamber";
import { errorResponse, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    requireLocalRequest(request);
    const { id } = await context.params;
    const profile = await getProfileStore().get(id);
    if (!profile) return Response.json({ error: "Profile not found." }, { status: 404 });
    return Response.json(await previewProfileApply(profile, getOpenChamberPaths()));
  } catch (error) {
    return errorResponse(error);
  }
}
