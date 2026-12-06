import { describe, expect, it } from "vitest";
import { HttpError, readJsonBody, requireLocalRequest } from "@/lib/http";

describe("local HTTP boundary", () => {
  it("allows same-origin loopback requests and rejects remote or cross-origin requests", () => {
    expect(() => requireLocalRequest(new Request("http://127.0.0.1:3000/api/overview", { headers: { origin: "http://127.0.0.1:3000" } }))).not.toThrow();
    expect(() => requireLocalRequest(new Request("http://localhost:3000/api/profiles", { headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" } }))).not.toThrow();
    expect(() => requireLocalRequest(new Request("http://127.0.0.1:3000/api/profiles", { headers: { origin: "https://attacker.invalid" } }))).toThrow(HttpError);
    expect(() => requireLocalRequest(new Request("http://example.com/api/profiles"))).toThrow(HttpError);
    expect(() => requireLocalRequest(new Request("http://localhost:3000/api/profiles", { headers: { host: "attacker.invalid", origin: "http://attacker.invalid" } }))).toThrow(HttpError);
  });

  it("rejects oversized JSON requests after checking declared and actual byte lengths", async () => {
    await expect(readJsonBody(new Request("http://127.0.0.1", { method: "POST", headers: { "content-length": "100" }, body: "{}" }), 10)).rejects.toThrow(/size/i);
    await expect(readJsonBody(new Request("http://127.0.0.1", { method: "POST", body: JSON.stringify({ value: "123456789" }) }), 10)).rejects.toThrow(/size/i);
  });

  it("cancels a streamed JSON body as soon as it exceeds the byte limit", async () => {
    let cancelled = false;
    let pullCount = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pullCount++ === 0) controller.enqueue(new Uint8Array(11));
        else controller.close();
      },
      cancel() { cancelled = true; },
    });
    const request = new Request("http://127.0.0.1", { method: "POST", body, duplex: "half" } as RequestInit);

    await expect(readJsonBody(request, 10)).rejects.toThrow(/size/i);
    expect(cancelled).toBe(true);
  });
});
