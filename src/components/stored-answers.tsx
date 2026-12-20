import { useCallback, useEffect, useState } from "react";
import { GlobeIcon, Trash2Icon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Item, ItemContent, ItemTitle, ItemActions } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  clearAnswers,
  deleteAnswer,
  forgetField,
  listAnswers,
  promoteToGlobal,
  type AnswerRecord,
} from "@/lib/answers-db";

/**
 * The extension keeps answers on disk to avoid retyping, so it has to be
 * inspectable and reversible. Nothing is written without the user having
 * applied a fill or submitted a form themselves.
 */
export function StoredAnswers() {
  const [records, setRecords] = useState<AnswerRecord[] | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  const refresh = useCallback(async () => {
    setRecords(await listAnswers());
  }, []);

  useEffect(() => {
    let cancelled = false;

    listAnswers().then((stored) => {
      if (!cancelled) setRecords(stored);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // A destructive action needs a second, deliberate click - not one tap.
  useEffect(() => {
    if (!confirmingClear) return;

    const timer = window.setTimeout(() => setConfirmingClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingClear]);

  if (records === null) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  }

  if (!records.length) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No answers stored yet</EmptyTitle>
          <EmptyDescription>
            Apply a form or submit one and the values are remembered for next time.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const handleDelete = async (record: AnswerRecord) => {
    // A field also has a site-scoped copy; forgetting by field clears both.
    const ok = await forgetField(record.fieldKey);
    await refresh();
    toast.add({
      title: ok ? `Forgot "${record.label}".` : `Could not forget "${record.label}".`,
      type: ok ? "success" : "error",
    });
  };

  const handleDeleteScope = async (record: AnswerRecord) => {
    const ok = await deleteAnswer(record.key);
    await refresh();
    toast.add({
      title: ok ? `Removed "${record.label}".` : `Could not remove "${record.label}".`,
      type: ok ? "success" : "error",
    });
  };

  const handlePromote = async (record: AnswerRecord) => {
    // Replaces the global copy, so a corrected answer can fix a wrong one.
    const ok = await promoteToGlobal(record);
    await refresh();
    toast.add({
      title: ok
        ? `"${record.label}" is now reused on every site.`
        : `Could not promote "${record.label}".`,
      type: ok ? "success" : "error",
    });
  };

  const handleClear = async () => {
    if (!confirmingClear) {
      setConfirmingClear(true);
      return;
    }

    const ok = await clearAnswers();
    setConfirmingClear(false);
    await refresh();
    toast.add({
      title: ok ? "All stored answers deleted." : "Could not delete stored answers.",
      type: ok ? "success" : "error",
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">
          Stored answers
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
            {records.length}
          </span>
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={confirmingClear ? "destructive" : "ghost"}
                size="sm"
                onClick={handleClear}
                aria-label={
                  confirmingClear
                    ? "Confirm deleting all stored answers"
                    : "Delete all stored answers"
                }
              />
            }
          >
            <Trash2Icon data-icon="inline-start" />
            {confirmingClear ? "Confirm delete" : "Delete all"}
          </TooltipTrigger>
          <TooltipContent>
            {confirmingClear
              ? "Click again to delete every stored answer"
              : "Removes every stored answer"}
          </TooltipContent>
        </Tooltip>
      </div>

      <ul className="flex flex-col gap-1">
        {records.map((record) => (
          <li key={record.key}>
            <Item variant="muted" size="sm">
              <ItemContent>
                <ItemTitle className="truncate">{record.label}</ItemTitle>
                <span className="truncate text-xs text-muted-foreground">
                  {record.value}
                </span>
              </ItemContent>
              <ItemActions>
                <Badge variant={record.scope === "global" ? "default" : "outline"}>
                  {record.scope === "global" ? "All sites" : record.usedOn[0] ?? "Site"}
                </Badge>
                {record.scope === "site" && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => void handlePromote(record)}
                          aria-label={`Use stored answer for ${record.label} on all sites`}
                        />
                      }
                    >
                      <GlobeIcon />
                    </TooltipTrigger>
                    <TooltipContent>
                      Use on all sites (replaces the global answer)
                    </TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() =>
                          void (
                            record.scope === "global"
                              ? handleDelete(record)
                              : handleDeleteScope(record)
                          )
                        }
                        aria-label={
                          record.scope === "global"
                            ? `Delete stored answer for ${record.label} on all sites`
                            : `Delete stored answer for ${record.label} on this site`
                        }
                      />
                    }
                  >
                    <Trash2Icon />
                  </TooltipTrigger>
                  <TooltipContent>
                    {record.scope === "global"
                      ? "Forget this field everywhere"
                      : "Remove for this site only"}
                  </TooltipContent>
                </Tooltip>
              </ItemActions>
            </Item>
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground">
        Kept in this extension&apos;s isolated storage. Fields marked high risk, such
        as salary or work authorization, are never stored.
      </p>
    </div>
  );
}