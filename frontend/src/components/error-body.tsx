import { CodeView } from "@/components/code-view";

function isJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The raw body of an error answer, shown exactly as received. */
export function ErrorBody({ body, label }: { body: string; label: string }) {
  return (
    <CodeView
      value={body}
      language={isJson(body) ? "json" : "plaintext"}
      label={label}
      maxHeight={320}
    />
  );
}
