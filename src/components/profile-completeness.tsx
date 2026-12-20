import { CircleCheckIcon, CircleDashedIcon } from "lucide-react";

import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import type { CompletenessSection } from "@/lib/completeness";

type ProfileCompletenessProps = {
  sections: CompletenessSection[];
};

export function ProfileCompleteness({ sections }: ProfileCompletenessProps) {
  const completedCount = sections.filter((section) => section.done).length;

  return (
    <div className="flex flex-col gap-3">
      <Progress
        value={completedCount}
        max={sections.length}
        aria-label="Profile completeness"
        className="flex-nowrap items-center gap-2"
      >
        <ProgressLabel className="text-xs whitespace-nowrap text-muted-foreground">
          Completeness
        </ProgressLabel>
        <ProgressValue className="text-xs font-medium tabular-nums">
          {() => `${completedCount}/${sections.length}`}
        </ProgressValue>
      </Progress>

      {/* @xs is the first container breakpoint the ~420px widget reaches:
          @lg never activated there and the third column never showed. */}
      <ul className="grid grid-cols-2 gap-1.5 @xs:grid-cols-3">
        {sections.map((section) => (
          <li
            key={section.id}
            className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2 py-1.5"
          >
            {section.done ? (
              <CircleCheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            ) : (
              <CircleDashedIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            )}
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{section.label}</span>
            <span className="sr-only">
              {section.done ? "Completed" : "Missing"}. {section.hint}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}