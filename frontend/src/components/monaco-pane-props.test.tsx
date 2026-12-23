import type { EditorProps } from "@monaco-editor/react";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodeView } from "./code-view";
import { JsonViewerDialog } from "./json-viewer-dialog";

const editor = vi.hoisted(() => ({ props: undefined as unknown }));
// jsdom has no matchMedia, which the theme reads
vi.mock("@/hooks/use-theme", () => ({
  useTheme: () => ({ effectiveTheme: "dark" }),
}));
vi.mock("@monaco-editor/react", () => ({
  loader: { init: async () => {} },
  Editor: (props: unknown) => {
    editor.props = props;
    return null;
  },
}));

const props = () => editor.props as EditorProps;
const json = '{\n  "a": 1\n}';

async function renderEditor(node: React.ReactNode) {
  render(node);
  await waitFor(() => expect(editor.props).toBeDefined());
}

function expectProps(value: string, ariaLabel: string) {
  expect(props().value).toBe(value);
  expect(props().options?.readOnly).toBe(true);
  expect(props().options?.ariaLabel).toBe(ariaLabel);
}

describe("the props of the Monaco editor", () => {
  beforeEach(() => {
    editor.props = undefined;
  });

  it("CodeView follows the height of the content", async () => {
    await renderEditor(
      <CodeView value="text" language="plaintext" label="Body" />,
    );
    expectProps("text", "Body");

    const mounted = {
      getContentHeight: () => 200,
      onDidContentSizeChange: vi.fn(),
    } as unknown as Parameters<NonNullable<EditorProps["onMount"]>>[0];
    act(() => props().onMount?.(mounted, {} as never));
    expect(props().height).toBe(200);
  });

  it("JsonViewerDialog", async () => {
    await renderEditor(
      <JsonViewerDialog data={{ a: 1 }} title="Title" onClose={vi.fn()} />,
    );
    expectProps(json, "Title");
  });
});
