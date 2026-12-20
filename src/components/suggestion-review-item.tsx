import { memo, useState } from "react";
import { CrosshairIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemHeader, ItemTitle } from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ReviewSuggestion } from "@/hooks/use-autofill-flow";

const LONG_VALUE_THRESHOLD = 120;

const SOURCE_LABEL: Record<ReviewSuggestion["source"], string> = {
  manual: "Manual lock",
  profile: "Profile",
  rules: "Rules",
  memory: "Remembered",
  ai: "AI",
};

const SOURCE_VARIANT: Record<
  ReviewSuggestion["source"],
  "default" | "secondary" | "outline"
> = {
  manual: "default",
  memory: "default",
  profile: "secondary",
  rules: "secondary",
  ai: "outline",
};

const CONFIDENCE_VARIANT: Record<
  ReviewSuggestion["confidence"],
  "default" | "secondary" | "outline"
> = {
  high: "default",
  medium: "secondary",
  low: "outline",
};

const RISK_VARIANT: Record<
  ReviewSuggestion["riskLevel"],
  "destructive" | "secondary" | "outline"
> = {
  high: "destructive",
  medium: "secondary",
  low: "outline",
};

type SuggestionReviewItemProps = {
  suggestion: ReviewSuggestion;
  onUpdate: (
    fieldId: string,
    patch: Partial<Pick<ReviewSuggestion, "accepted" | "editedValue">>,
  ) => void;
  onFocusField: (fieldId: string) => void;
};

export const SuggestionReviewItem = memo(function SuggestionReviewItem({
  suggestion,
  onUpdate,
  onFocusField,
}: SuggestionReviewItemProps) {
  const controlId = `suggestion-${suggestion.fieldId}`;
  // Chosen once: switching Input <-> Textarea mid-typing would unmount the
  // focused control and drop every keystroke after the threshold.
  const [useTextarea] = useState(
    () => suggestion.editedValue.length > LONG_VALUE_THRESHOLD,
  );
  const isEdited = suggestion.editedValue !== suggestion.originalValue;

  const controlProps = {
    id: controlId,
    value: suggestion.editedValue,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onUpdate(suggestion.fieldId, { editedValue: event.target.value }),
    onKeyDown: (
      event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      // The review lives inside the profile form: Enter in a single-line input
      // would submit and save the profile mid-review. The textarea keeps its
      // newline behavior.
      if (event.key === "Enter" && event.currentTarget.tagName === "INPUT") {
        event.preventDefault();
      }
    },
    onFocus: () => onFocusField(suggestion.fieldId),
  };

  return (
    <Item variant="outline" size="sm" className="flex-col items-stretch gap-2">
      <ItemHeader>
        <ItemTitle className="min-w-0 flex-1">{suggestion.label}</ItemTitle>
        <ItemActions>
          <Switch
            checked={suggestion.accepted}
            onCheckedChange={(checked) =>
              onUpdate(suggestion.fieldId, { accepted: Boolean(checked) })
            }
            aria-label={`Fill ${suggestion.label}`}
          />
        </ItemActions>
      </ItemHeader>

      <ItemContent className="gap-2">
        <p className="text-xs text-muted-foreground">{suggestion.reason}</p>

        <div className="flex flex-wrap items-center gap-1">
          <Badge variant={SOURCE_VARIANT[suggestion.source]}>
            {SOURCE_LABEL[suggestion.source]}
          </Badge>
          <Badge variant={CONFIDENCE_VARIANT[suggestion.confidence]}>
            {suggestion.confidence} confidence
          </Badge>
          <Badge variant={RISK_VARIANT[suggestion.riskLevel]}>
            {suggestion.riskLevel} risk
          </Badge>
          {isEdited && <Badge variant="secondary">Edited</Badge>}
          {suggestion.applyStatus === "applied" && <Badge>Applied</Badge>}
          {suggestion.applyStatus === "failed" && (
            <Badge variant="destructive">Failed</Badge>
          )}
        </div>

        <Field>
          <FieldLabel htmlFor={controlId} className="sr-only">
            Value for {suggestion.label}
          </FieldLabel>
          <div className="flex items-start gap-1.5">
            {useTextarea ? (
              <Textarea {...controlProps} rows={4} className="min-h-20 text-xs" />
            ) : (
              <Input {...controlProps} className="text-xs" />
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Locate ${suggestion.label} on the page`}
                    onClick={() => onFocusField(suggestion.fieldId)}
                  />
                }
              >
                <CrosshairIcon />
              </TooltipTrigger>
              <TooltipContent>Locate on page</TooltipContent>
            </Tooltip>
          </div>
        </Field>
      </ItemContent>
    </Item>
  );
});