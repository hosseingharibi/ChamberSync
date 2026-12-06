import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    return Response.json(await getProfileStore().getDevice());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    const body = await readJsonBody(request);
    if (!isRecord(body) || typeof body.name !== "string") return Response.json({ error: "A device name is required." }, { status: 422 });
    return Response.json(await getProfileStore().renameDevice(body.name));
  } catch (error) {
    return errorResponse(error);
  }
}
