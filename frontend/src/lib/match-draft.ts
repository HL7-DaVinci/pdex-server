import { isMemberBlock, type MemberBlock } from "@/lib/provider-match";

const DRAFT_STORAGE_KEY = "provider-match-draft";

function readDrafts(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(
      sessionStorage.getItem(DRAFT_STORAGE_KEY) ?? "{}",
    );
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // A corrupt store reads as empty
  }
  return {};
}

function isBlocks(value: unknown): value is MemberBlock[] {
  return Array.isArray(value) && value.length > 0 && value.every(isMemberBlock);
}

/**
 * The draft of `serverUrl`, only when it was made for `requester`, so that the
 * NPIs of one organization do not show for another. A draft of the form with
 * no requester counts as a draft for the empty requester.
 */
export function loadDraft(
  serverUrl: string,
  requester: string,
): MemberBlock[] | undefined {
  const draft = readDrafts()[serverUrl];
  if (isBlocks(draft)) {
    return requester === "" ? draft : undefined;
  }
  const entry = draft as { requester?: unknown; blocks?: unknown } | undefined;
  return entry?.requester === requester && isBlocks(entry.blocks)
    ? entry.blocks
    : undefined;
}

export function saveDraft(
  serverUrl: string,
  requester: string,
  blocks: MemberBlock[],
): void {
  sessionStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ ...readDrafts(), [serverUrl]: { requester, blocks } }),
  );
}

export function clearDraft(serverUrl: string): void {
  const { [serverUrl]: _removed, ...rest } = readDrafts();
  sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rest));
}
