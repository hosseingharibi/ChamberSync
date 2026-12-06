export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function requireLocalRequest(request: Request): void {
  const requestUrl = new URL(request.url);
  const requestHost = request.headers.get("host") ?? requestUrl.host;
  let authority: URL;
  try {
    authority = new URL(`${requestUrl.protocol}//${requestHost}`);
  } catch {
    throw new HttpError("Invalid request host.", 403);
  }
  if (authority.host !== requestHost.toLowerCase() || !new Set(["127.0.0.1", "localhost", "[::1]"]).has(authority.hostname)) {
    throw new HttpError("ChamberSync only accepts loopback requests.", 403);
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.protocol !== requestUrl.protocol || originUrl.host !== authority.host) throw new HttpError("Cross-origin requests are not allowed.", 403);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError("Invalid request origin.", 403);
    }
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new HttpError("Cross-origin requests are not allowed.", 403);
}

export async function readJsonBody(request: Request, maximumBytes = 1024 * 1024): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > maximumBytes) throw new HttpError("Request body exceeds the supported size.", 413);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maximumBytes) {
          try { await reader.cancel(); } catch { /* Keep the size error as the response. */ }
          throw new HttpError("Request body exceeds the supported size.", 413);
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError("Request body could not be read.", 400);
    } finally {
      reader.releaseLock();
    }
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError("Request body must be valid UTF-8 JSON.", 400);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError("Request body must be valid JSON.", 400);
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  const message = error instanceof Error ? error.message : "An unexpected error occurred.";
  return Response.json({ error: message || "An unexpected error occurred." }, { status: 400 });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
