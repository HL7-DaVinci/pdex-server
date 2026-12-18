import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ClinicalTable } from "@/components/clinical-table";
import { CodeView } from "@/components/code-view";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import type { Manifest, ManifestFile } from "@/lib/async-job";
import { NdjsonFile, ndjsonFileOptions, useNdjsonFile } from "./ndjson-file";

type ManifestRow = ManifestFile & { list: "output" | "error" };
type OpenView = { kind: "rows" | "raw-file" | "raw-manifest"; url: string };

function ndjsonFileName(type: string, url: string): string {
  const lastSegment = new URL(url, window.location.origin).pathname
    .split("/")
    .filter(Boolean)
    .pop();
  const base = (lastSegment ?? "file").replace(/\.ndjson$/i, "");
  return `${type}-${base}.ndjson`.replace(/[^A-Za-z0-9._-]/g, "_");
}

/** Saves the file of a row. The read is shared with the Open and Raw views. */
function DownloadButton({ row }: { row: ManifestRow }) {
  const queryClient = useQueryClient();
  const download = useMutation({
    mutationFn: async () => {
      const { text } = await queryClient.fetchQuery({
        ...ndjsonFileOptions(row.url),
        staleTime: Infinity,
      });
      const objectUrl = URL.createObjectURL(
        new Blob([text], { type: "application/fhir+ndjson" }),
      );
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = ndjsonFileName(row.type, row.url);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    },
    // The common report skips a 401, but this action needs its own answer
    onError: (error) => {
      if (error.status !== 401) return;
      const title = `GET ${row.url} failed (401)`;
      toast.error(title, {
        description: error.message,
        id: title,
        duration: 10000,
      });
    },
  });
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-6 px-2 text-xs"
      aria-label={`Download ${row.url}`}
      disabled={download.isPending}
      onClick={() => download.mutate()}
    >
      Download
    </Button>
  );
}

/** The `output` and `error` files of a job manifest, with the one view that is open. */
export function ManifestTable({
  manifest,
  rawManifest,
}: {
  manifest: Manifest;
  /** The exact text of the status answer, when it is known. */
  rawManifest?: { url: string; text: string };
}) {
  const [open, setOpen] = useState<OpenView>();
  const rawFile = useNdjsonFile(
    open?.kind === "raw-file" ? open.url : undefined,
  );
  const rows: ManifestRow[] = [
    ...manifest.output.map((file) => ({ ...file, list: "output" as const })),
    ...manifest.error.map((file) => ({ ...file, list: "error" as const })),
  ];

  const isOpen = (kind: OpenView["kind"], url: string) =>
    open?.kind === kind && open.url === url;
  const toggle = (kind: OpenView["kind"], url: string) =>
    setOpen(isOpen(kind, url) ? undefined : { kind, url });
  const buttonProps = (kind: OpenView["kind"], url: string) => ({
    variant: isOpen(kind, url) ? ("secondary" as const) : ("outline" as const),
    "aria-pressed": isOpen(kind, url),
    onClick: () => toggle(kind, url),
  });

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex items-center gap-3">
        <h3 className="text-sm font-semibold">Manifest files</h3>
        {rawManifest && (
          <Button size="sm" {...buttonProps("raw-manifest", rawManifest.url)}>
            Raw manifest
          </Button>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {`transactionTime ${manifest.transactionTime}`}
        </p>
        <ClinicalTable
          columns={[
            { header: "List", accessor: (row) => row.list },
            { header: "Type", accessor: (row) => row.type },
            {
              header: "URL",
              accessor: (row) => row.url,
              className: "font-mono text-xs break-all",
            },
            { header: "Count", accessor: (row) => row.count ?? "-" },
            {
              header: "File",
              accessor: (row) => (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    className="h-6 px-2 text-xs"
                    aria-label={`Open ${row.url}`}
                    {...buttonProps("rows", row.url)}
                  >
                    Open
                  </Button>
                  <Button
                    size="sm"
                    className="h-6 px-2 text-xs"
                    aria-label={`Raw ${row.url}`}
                    {...buttonProps("raw-file", row.url)}
                  >
                    Raw
                  </Button>
                  <DownloadButton row={row} />
                </span>
              ),
            },
          ]}
          data={rows}
          keyExtractor={(row, index) => `${row.list}-${index}`}
          emptyMessage="No files in the manifest"
        />
        {open &&
          (open.kind === "rows" ? (
            <NdjsonFile url={open.url} />
          ) : (
            <div className="space-y-2">
              <p className="font-mono text-xs text-muted-foreground break-all">{`GET ${open.url}`}</p>
              <QueryError error={rawFile.error} />
              {open.kind === "raw-file" && rawFile.isLoading && (
                <p className="text-xs text-muted-foreground">Loading</p>
              )}
              <CodeView
                value={
                  open.kind === "raw-manifest"
                    ? (rawManifest?.text ?? "")
                    : (rawFile.data?.text ?? "")
                }
                language={open.kind === "raw-manifest" ? "json" : "plaintext"}
                label={`Raw ${open.url}`}
              />
            </div>
          ))}
      </div>
    </section>
  );
}
