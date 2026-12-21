import { useRef, useState } from "react";
import { DownloadIcon, UploadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { listAnswers, replaceAnswers } from "@/lib/answers-db";
import { buildBackup, parseBackup } from "@/lib/backup";
import { getStorageState, saveStorageState } from "@/lib/storage";

function download(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function toErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function DataBackup() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const handleExport = async () => {
    setBusy(true);

    try {
      const [state, answers] = await Promise.all([
        getStorageState(),
        listAnswers(),
      ]);
      const bundle = buildBackup(state, answers, { includeApiKey: false });
      const date = new Date().toISOString().slice(0, 10);

      download(`job-extension-backup-${date}.json`, JSON.stringify(bundle, null, 2));
      toast.add({
        title: "Backup exported.",
        description: "The API key was not included.",
        type: "success",
      });
    } catch (error) {
      toast.add({
        title: toErrorMessage(error, "Could not export backup."),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (file: File) => {
    setBusy(true);

    try {
      const text = await file.text();
      const result = parseBackup(JSON.parse(text) as unknown);

      if (!result.ok) throw new Error(result.error);

      const confirmed = window.confirm(
        "Import this backup? It will replace your current profile, settings, history and answers.",
      );
      if (!confirmed) return;

      const current = await getStorageState();
      const settings = result.bundle.apiKeyIncluded
        ? result.bundle.settings
        : { ...result.bundle.settings, apiKey: current.settings.apiKey };

      await saveStorageState({
        ...current,
        settings,
        profile: result.bundle.profile,
        history: result.bundle.history,
      });

      const replaced = await replaceAnswers(result.bundle.answers);
      if (!replaced) throw new Error("Could not replace stored answers.");

      toast.add({ title: "Backup imported.", type: "success" });
      window.location.reload();
    } catch (error) {
      toast.add({
        title: toErrorMessage(error, "Could not import backup."),
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">Backup</span>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExport()}
            disabled={busy}
          >
            <DownloadIcon data-icon="inline-start" />
            Export
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
          >
            <UploadIcon data-icon="inline-start" />
            Import
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleImport(file);
            }}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Export includes your profile, answers, settings and site history without
        the API key. Import replaces your current data.
      </p>
    </div>
  );
}