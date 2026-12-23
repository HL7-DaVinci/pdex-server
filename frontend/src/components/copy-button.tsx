import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** `what` names the copied text in the toast. */
export function CopyButton({
  text,
  what = "JSON",
  label = "Copy",
  size,
  className,
}: {
  text: string;
  what?: string;
  label?: string;
  size: "xs" | "sm";
  className?: string;
}) {
  const [copiedText, setCopiedText] = useState<string>();
  const copied = copiedText === text;

  useEffect(() => {
    if (copiedText === undefined) {
      return;
    }
    const timer = setTimeout(() => setCopiedText(undefined), 2000);
    return () => clearTimeout(timer);
  }, [copiedText]);

  const copy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      toast.success(`${what} copied to clipboard`);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  return (
    <Button
      variant="outline"
      size={size}
      className={className}
      onClick={() => void copy()}
    >
      {copied ? (
        <>
          <Check aria-hidden />
          Copied
        </>
      ) : (
        <>
          <Copy aria-hidden />
          {label}
        </>
      )}
    </Button>
  );
}
