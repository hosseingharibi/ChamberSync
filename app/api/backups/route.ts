import { errorResponse, isRecord, readJsonBody, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    return Response.json(await getProfileStore().listBackups());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    const body = await readJsonBody(request);
    if (!isRecord(body) || typeof body.profileId !== "string") return Response.json({ error: "Profile ID is required." }, { status: 422 });
    const backup = await getProfileStore().createBackup(body.profileId, "manual backup");
    await getProfileStore().recordActivity({ type: "backup-created", profileId: backup.profileId, profileName: backup.profileName, detail: "Created a manual profile backup.", changeCount: 0 });
    return Response.json(backup, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
