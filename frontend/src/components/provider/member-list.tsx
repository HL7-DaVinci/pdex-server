import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  emptyFieldCount,
  fieldsFromBlock,
  type MemberBlock,
  memberLabel,
} from "@/lib/provider-match";
import { cn } from "@/lib/utils";

export function MemberList({
  members,
  selectedKey,
  onSelect,
  onAdd,
  onClear,
}: {
  members: { key: number; block: MemberBlock }[];
  selectedKey: number;
  onSelect: (key: number) => void;
  onAdd: () => void;
  onClear: () => void;
}) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Members of the request</h3>
      <ul className="space-y-1">
        {members.map(({ key, block }, index) => {
          const { birthDate, memberId } = fieldsFromBlock(block);
          const empty = emptyFieldCount(block);
          const label = memberLabel(block);
          return (
            <li key={key}>
              <button
                type="button"
                aria-current={key === selectedKey ? "true" : undefined}
                aria-label={`Member ${index + 1}: ${label}${empty > 0 ? `, ${empty} empty ${empty === 1 ? "field" : "fields"}` : ""}`}
                onClick={() => onSelect(key)}
                className={cn(
                  "flex w-full cursor-pointer gap-3 rounded-md px-3 py-2 text-left",
                  key === selectedKey ? "bg-primary/10" : "hover:bg-muted/60",
                )}
              >
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="block truncate text-sm font-medium">
                    {label}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[
                      birthDate,
                      memberId,
                      empty > 0
                        ? `${empty} empty ${empty === 1 ? "field" : "fields"}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" - ")}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onAdd}>
          <Plus aria-hidden className="size-4" />
          Add member
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={onClear}
        >
          Clear request
        </Button>
      </div>
    </div>
  );
}
