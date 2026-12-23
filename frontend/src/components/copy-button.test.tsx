import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./copy-button";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const writeText = vi.fn();

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

describe("CopyButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    writeText.mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("writes the text and shows Copied for 2 seconds", async () => {
    render(<CopyButton text="abc" what="Token" label="Copy token" size="sm" />);
    await click("Copy token");

    expect(writeText).toHaveBeenCalledWith("abc");
    expect(toast.success).toHaveBeenCalledWith("Token copied to clipboard");
    screen.getByRole("button", { name: "Copied" });

    act(() => vi.advanceTimersByTime(1999));
    screen.getByRole("button", { name: "Copied" });
    act(() => vi.advanceTimersByTime(1));
    screen.getByRole("button", { name: "Copy token" });
  });

  it("keeps the label when the clipboard refuses", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<CopyButton text="abc" size="xs" />);
    await click("Copy");

    expect(toast.error).toHaveBeenCalledWith("Failed to copy to clipboard");
    expect(toast.success).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Copy" });
  });

  it("writes nothing for an empty text", async () => {
    render(<CopyButton text="" size="xs" />);
    await click("Copy");

    expect(writeText).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Copy" });
  });
});
