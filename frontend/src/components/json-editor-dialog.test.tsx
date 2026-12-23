import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JsonEditorDialog } from "./json-editor-dialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// jsdom has no matchMedia, which the theme reads
vi.mock("@/hooks/use-theme", () => ({
  useTheme: () => ({ effectiveTheme: "light" }),
}));
vi.mock("@monaco-editor/react", () => ({
  loader: { init: async () => {} },
  Editor: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (value: string) => void;
    options: { readOnly: boolean };
  }) => (
    <textarea
      aria-label="JSON"
      value={value}
      data-read-only={String(options.readOnly)}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

async function save(successToast?: boolean, answer?: false) {
  const onSave = vi.fn(() => answer);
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

  it.each<[number, string, boolean | undefined, false | undefined]>([
    [1, "a save", undefined, undefined],
    [0, "a save with successToast off", false, undefined],
    [0, "data that the caller refuses", true, false],
  ])(
    "gives %i success toasts for %s",
    async (count, _name, toastOn, answer) => {
      await save(toastOn, answer);
      expect(toast.success).toHaveBeenCalledTimes(count);
    },
  );

  const data = { a: 1 };
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const question = () => screen.queryByText("Discard the changes?");

  async function open({ edit = true, saving = false } = {}) {
    const onClose = vi.fn();
    const onSave = vi.fn((): undefined => undefined);
    const dialog = (locked: boolean) => (
      <JsonEditorDialog
        data={data}
        title="Title"
        saving={locked}
        onClose={onClose}
        onSave={onSave}
      />
    );
    const view = render(dialog(false));
    const editor = await screen.findByLabelText("JSON");
    expect(editor).toHaveValue('{\n  "a": 1\n}');
    expect(editor).toHaveAttribute("data-read-only", "false");
    if (edit) fireEvent.change(editor, { target: { value: '{"a":2}' } });
    if (saving) view.rerender(dialog(true));
    return { onClose, onSave };
  }

  it.each([
    ["with no change", { edit: false }],
    ["while saving", { saving: true }],
  ])("closes at once %s", async (_, options) => {
    const { onClose } = await open(options);
    click("Close");
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("copies the edited text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await open();
    click("Copy");
    expect(writeText).toHaveBeenCalledWith('{"a":2}');
    await screen.findByRole("button", { name: "Copied" });
    vi.unstubAllGlobals();
  });

  it("locks the editor and Save while saving", async () => {
    await open({ saving: true });
    expect(screen.getByLabelText("JSON")).toHaveAttribute(
      "data-read-only",
      "true",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it.each(["Keep editing", "Escape"])(
    "keeps the text and the focus after %s in the question",
    async (way) => {
      const { onClose, onSave } = await open();
      const editor = screen.getByLabelText("JSON");
      editor.focus();
      fireEvent.keyDown(editor, { key: "Escape" });
      expect(question()).toBeInTheDocument();
      if (way === "Escape") {
        fireEvent.keyDown(screen.getByText("Keep editing"), { key: way });
      } else click(way);
      await waitFor(() => expect(editor).toHaveFocus());
      expect(question()).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(editor).toHaveValue('{"a":2}');
      click("Save");
      expect(onSave).toHaveBeenCalledWith({ a: 2 });
    },
  );

  it("closes one time after Discard changes", async () => {
    const { onClose } = await open();
    click("Close");
    click("Discard changes");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
