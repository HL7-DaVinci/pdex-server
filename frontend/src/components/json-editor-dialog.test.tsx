import { fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JsonEditorDialog } from "./json-editor-dialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// jsdom has no matchMedia, which the theme reads
vi.mock("@/hooks/use-theme", () => ({
  useTheme: () => ({ effectiveTheme: "light" }),
}));
vi.mock("@monaco-editor/react", () => ({
  Editor: ({
    onChange,
    options,
  }: {
    onChange: (value: string) => void;
    options: { readOnly: boolean };
  }) => (
    <textarea
      aria-label="JSON"
      data-read-only={String(options.readOnly)}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

async function save(successToast?: boolean) {
  const onSave = vi.fn();
  render(
    <JsonEditorDialog
      data={{ a: 1 }}
      title="Title"
      successToast={successToast}
      onClose={vi.fn()}
      onSave={onSave}
    />,
  );
  fireEvent.change(await screen.findByLabelText("JSON"), {
    target: { value: '{"a":2}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledWith({ a: 2 });
}

describe("JsonEditorDialog", () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
  });

  it("says that the changes are saved", async () => {
    await save();
    expect(toast.success).toHaveBeenCalledWith("Changes saved");
  });

  it("says nothing with successToast off", async () => {
    await save(false);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([true, false])("locks the editor with saving %s", async (saving) => {
    render(
      <JsonEditorDialog
        data={{ a: 1 }}
        title="Title"
        saving={saving || undefined}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const editor = await screen.findByLabelText("JSON");
    fireEvent.change(editor, { target: { value: '{"a":2}' } });

    expect(editor).toHaveAttribute("data-read-only", String(saving));
    const button = screen.getByRole("button", { name: "Save" });
    if (saving) expect(button).toBeDisabled();
    else expect(button).toBeEnabled();
  });
});
