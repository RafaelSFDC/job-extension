import { useCallback, useEffect, useState } from "react";
import { Trash2Icon } from "lucide-react";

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
  type AnswerRecord,
} from "@/lib/answers-db";

/**
 * The extension keeps answers on disk to avoid retyping, so it has to be
 * inspectable and reversible. Nothing is written without the user having
 * applied a fill or submitted a form themselves.
 */
export function StoredAnswers() {
  const [records, setRecords] = useState<AnswerRecord[] | null>(null);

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
    await forgetField(record.fieldKey);
    await refresh();
    toast.add({ title: `Forgot "${record.label}".`, type: "success" });
  };

  const handleDeleteScope = async (record: AnswerRecord) => {
    await deleteAnswer(record.key);
    await refresh();
    toast.add({ title: `Removed "${record.label}".`, type: "success" });
  };

  const handleClear = async () => {
    await clearAnswers();
    await refresh();
    toast.add({ title: "All stored answers deleted.", type: "success" });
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
                variant="ghost"
                size="sm"
                onClick={handleClear}
                aria-label="Delete all stored answers"
              />
            }
          >
            <Trash2Icon data-icon="inline-start" />
            Delete all
          </TooltipTrigger>
          <TooltipContent>Removes every stored answer</TooltipContent>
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