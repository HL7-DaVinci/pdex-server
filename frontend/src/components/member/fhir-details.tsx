import type { FhirResource } from "fhir/r4";
import { Braces } from "lucide-react";
import { useState } from "react";
import { JsonViewerDialog } from "@/components/json-viewer-dialog";
import { Button } from "@/components/ui/button";

function typeAndId(resource: FhirResource): string {
  const type = resource.resourceType ?? "(no resourceType)";
  return resource.id ? `${type}/${resource.id}` : type;
}

export function JsonButton({ resource }: { resource: FhirResource }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        aria-label={`View JSON of ${typeAndId(resource)}`}
        onClick={() => setOpen(true)}
      >
        <Braces aria-hidden className="size-3" />
        JSON
      </Button>
      {open && (
        <JsonViewerDialog data={resource} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function ResourceRef({
  resource,
  idOnly = false,
}: {
  resource: FhirResource;
  idOnly?: boolean;
}) {
  return (
    <span
      className={
        idOnly
          ? "flex items-center justify-between gap-2"
          : "inline-flex items-center gap-2"
      }
    >
      <span className="font-mono text-xs">
        {(idOnly && resource.id) || typeAndId(resource)}
      </span>
      <JsonButton resource={resource} />
    </span>
  );
}
