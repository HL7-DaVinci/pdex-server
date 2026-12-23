export function Count({ value }: { value: number }) {
  return (
    <>
      {" "}
      <span className="text-sm font-normal text-muted-foreground">
        (<span className="tabular">{value}</span>)
      </span>
    </>
  );
}
