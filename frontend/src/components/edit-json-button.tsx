import { Braces } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

export function EditJsonButton(
  props: Omit<ComponentProps<typeof Button>, "variant" | "children">,
) {
  return (
    <Button variant="outline" size="xs" {...props}>
      <Braces aria-hidden className="size-3" />
      Edit JSON
    </Button>
  );
}
