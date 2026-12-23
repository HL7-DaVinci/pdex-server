export function NameAndReference({
  name,
  reference,
}: {
  name?: string;
  reference?: string;
}) {
  if (!reference || reference === name) return name;
  return (
    <>
      {name}
      {name && " "}
      <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
        {reference}
      </span>
    </>
  );
}
