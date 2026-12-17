/** Raw values, one on each line, in monospace. */
export function ValueLines({ values }: { values: string[] }) {
  return (
    <div className="font-mono text-xs break-all">
      {values.map((value, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a list can hold one value two times
        <div key={index}>{value}</div>
      ))}
    </div>
  );
}
