import { describe, expect, it } from "vitest";
import { collectionReportDetails } from "@/lib/collection-report";

describe("collection report summaries", () => {
  it("formats per-resource status, path, and reason for user-visible sync errors", () => {
    expect(collectionReportDetails({ collection: [{
      path: "opencode/skills/private/SKILL.md", status: "unreadable", reason: "Could not read resource bytes.",
    }] })).toBe("Collection details: unreadable: opencode/skills/private/SKILL.md (Could not read resource bytes.).");
  });

  it("bounds a long report summary and handles malformed response data", () => {
    const collection = Array.from({ length: 20 }, (_, index) => ({ path: `item-${index}`, status: "failed" }));
    expect(collectionReportDetails({ collection })).toContain("and 8 more");
    expect(collectionReportDetails({ collection: "not-an-array" })).toBeNull();
    expect(collectionReportDetails(null)).toBeNull();
  });
});
