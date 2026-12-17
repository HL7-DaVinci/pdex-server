import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildMatchRequest, type MemberBlock } from "@/lib/provider-match";
import { RequestReview } from "./request-review";

vi.mock("@/components/code-view", () => ({ CodeView: () => null }));

describe("RequestReview", () => {
  it("renders a block with an odd payor identifier", () => {
    const block = {
      patient: {},
      coverage: { payor: [{ identifier: { value: {} } }] },
      consent: {},
    } as unknown as MemberBlock;
    expect(() =>
      render(
        <RequestReview
          blocks={[block]}
          request={buildMatchRequest([block])}
          sending={false}
          error={null}
          onBack={vi.fn()}
          onSend={vi.fn()}
        />,
      ),
    ).not.toThrow();
  });
});
