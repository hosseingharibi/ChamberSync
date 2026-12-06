import { randomUUID } from "node:crypto";
import { decodeProfileArchive } from "@/lib/archive";
import { HttpError, errorResponse, requireLocalRequest } from "@/lib/http";
import { getProfileStore } from "@/lib/storage";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

async function readBoundedRequestBody(request: Request, limit: number): Promise<Uint8Array> {
  if (!request.body) throw new HttpError("Profile archive body is empty.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError("Profile archive exceeds the 64 MiB upload limit.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalRequest(request);
    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_UPLOAD_BYTES) throw new HttpError("Profile archive exceeds the 64 MiB upload limit.", 413);
    const bytes = await readBoundedRequestBody(request, MAX_UPLOAD_BYTES);
    const profile = await decodeProfileArchive(bytes);
    const now = new Date().toISOString();
    profile.metadata = {
      ...profile.metadata,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
      profileVersion: 1,
    };
    const store = getProfileStore();
    await store.create(profile);
    await store.recordActivity({ type: "profile-imported", profileId: profile.metadata.id, profileName: profile.metadata.name, detail: "Validated and imported a portable archive. No files were applied to OpenChamber yet.", changeCount: profile.resources.length });
    return Response.json(profile, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
