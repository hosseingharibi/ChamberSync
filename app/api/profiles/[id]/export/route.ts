import { encodeProfileArchive } from "@/lib/archive";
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
    const bytes = encodeProfileArchive(profile);
    const body = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(body).set(bytes);
    return new Response(body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="chambersync-${id}.csync"`,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
