import type { ScanFieldsResponse } from "./messaging";
import { MAX_SCAN_FIELDS } from "./types";

export type ParsedFrameFieldId = {
  frameId: number;
  localId: string;
};

/**
 * Field ids produced by the background are `f<frameId>:<localId>`. An
 * unprefixed id belongs to the top frame.
 */
export function parseFrameFieldId(fieldId: string): ParsedFrameFieldId {
  const match = /^f(\d+):(.*)$/.exec(fieldId);
  if (!match) return { frameId: 0, localId: fieldId };

  return { frameId: Number(match[1]), localId: match[2] };
}

export type FrameScanResult = {
  frameId: number;
  response: ScanFieldsResponse | null;
};

/**
 * Merges per-frame scans into one response. Field ids are prefixed with the
 * frame so they stay unique and can be routed back on apply. Metadata always
 * comes from the top document: a subframe's URL would poison site identity.
 */
export function mergeFrameScans(results: FrameScanResult[]): ScanFieldsResponse {
  const metadata = results.find((entry) => entry.frameId === 0)?.response;

  const mergedFields = results.flatMap(({ frameId, response }) =>
    (response?.fields ?? []).map((field) => ({
      ...field,
      id: `f${frameId}:${field.id}`,
    })),
  );

  return {
    // The background refuses oversized forms, so cap the merged result here
    // instead of rejecting a legitimate multi-frame application wholesale.
    fields: mergedFields.slice(0, MAX_SCAN_FIELDS),
    truncated:
      mergedFields.length > MAX_SCAN_FIELDS ||
      results.some((entry) => entry.response?.truncated),
    jobDescription: metadata?.jobDescription ?? "",
    pageTitle: metadata?.pageTitle ?? "",
    siteUrl: metadata?.siteUrl ?? "",
    ats: metadata?.ats ?? "generic",
  };
}
