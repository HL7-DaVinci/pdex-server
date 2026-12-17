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

export function loadDraft(serverUrl: string): MemberBlock[] | undefined {
  const draft = readDrafts()[serverUrl];
  return Array.isArray(draft) && draft.length > 0 && draft.every(isMemberBlock)
    ? draft
    : undefined;
}

export function saveDraft(serverUrl: string, blocks: MemberBlock[]): void {
  sessionStorage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({ ...readDrafts(), [serverUrl]: blocks }),
  );
}

export function clearDraft(serverUrl: string): void {
  const { [serverUrl]: _removed, ...rest } = readDrafts();
  sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rest));
}
