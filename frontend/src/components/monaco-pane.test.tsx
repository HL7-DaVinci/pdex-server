import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { JsonEditorDialog } from "./json-editor-dialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// jsdom has no matchMedia, which the theme reads
vi.mock("@/hooks/use-theme", () => ({
  useTheme: () => ({ effectiveTheme: "light" }),
}));
vi.mock("@monaco-editor/react", () => ({
  Editor: () => null,
  loader: {
    init: () => Promise.reject(new Error("Monaco does not load")),
  },
}));

describe("MonacoPane without Monaco", () => {
  it("edits and saves in the textarea, which saving locks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onSave = vi.fn((): undefined => undefined);
    const dialog = (saving: boolean) => (
      <JsonEditorDialog
        data={{ a: 1 }}
        title="Title"
        saving={saving}
        onClose={vi.fn()}
        onSave={onSave}
      />
    );
    const view = render(dialog(false));
    const textarea = await screen.findByRole("textbox", { name: "Title" });
    expect(textarea).toHaveValue('{\n  "a": 1\n}');
    fireEvent.change(textarea, { target: { value: '{"a":2}' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ a: 2 });

    view.rerender(dialog(true));
    expect(textarea).toHaveAttribute("readonly");
    vi.restoreAllMocks();
  });
});
