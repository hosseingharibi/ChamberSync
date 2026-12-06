export function collectionReportDetails(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("collection" in value) || !Array.isArray(value.collection)) return null;
  const entries: Array<{ path: string; status: string; reason?: string }> = [];
  for (const item of value.collection as unknown[]) {
    if (!item || typeof item !== "object" || !("path" in item) || typeof item.path !== "string" || !("status" in item) || typeof item.status !== "string") continue;
    entries.push({ path: item.path, status: item.status, ...("reason" in item && typeof item.reason === "string" ? { reason: item.reason } : {}) });
  }
  if (entries.length === 0) return null;
  const summary = entries.slice(0, 12).map(({ status, path, reason }) => `${status}: ${path}${reason ? ` (${reason})` : ""}`).join("; ");
  const more = entries.length > 12 ? `; and ${entries.length - 12} more` : "";
  return `Collection details: ${summary}${more}.`;
}
