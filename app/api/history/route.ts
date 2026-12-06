import { errorResponse, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    return Response.json(await getProfileStore().listActivity());
  } catch (error) {
    return errorResponse(error);
  }
}
