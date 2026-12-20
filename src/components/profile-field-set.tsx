import type { FieldErrors, FieldPath, UseFormReturn } from "react-hook-form";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ProfileFormValues } from "@/lib/profile-schema";

type ProfileGroupId = "rawSources" | "structuredProfile";

type ProfileFieldName<TGroupId extends ProfileGroupId> =
  keyof ProfileFormValues[TGroupId];

export type ProfileFieldConfig<TGroupId extends ProfileGroupId> = {
  group: TGroupId;
  name: ProfileFieldName<TGroupId>;
  label: string;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "url";
  multiline?: boolean;
  rows?: number;
  description?: string;
};

type AnyProfileFieldConfig = {
  [TGroupId in ProfileGroupId]: ProfileFieldConfig<TGroupId>;
}[ProfileGroupId];

export type ProfileFieldGroupConfig = {
  id: string;
  fields: AnyProfileFieldConfig[];
  columns?: 1 | 2;
};

type ProfileFieldSetProps = {
  groups: ProfileFieldGroupConfig[];
  form: UseFormReturn<ProfileFormValues>;
};

function getFieldError(
  errors: FieldErrors<ProfileFormValues>,
  field: AnyProfileFieldConfig,
) {
  const groupErrors = errors[field.group];

  if (!groupErrors || typeof groupErrors === "object" && "message" in groupErrors) {
    return undefined;
  }

  const fieldError = (
    groupErrors as Record<
      string,
      { message?: string } | undefined
    >
  )[field.name];

  return typeof fieldError?.message === "string" ? fieldError : undefined;
}

export function ProfileFieldSet({ groups, form }: ProfileFieldSetProps) {
  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => (
        // The grid query must resolve against the available width, and an
        // element is never its own container: FieldGroup declares
        // @container/field-group for its children, so the grid lives in a
        // wrapper container. @xs (320px) is the first breakpoint the widget
        // can reach; @md (448px) never activated there.
        <div key={group.id} className="@container">
          <FieldGroup
            className={group.columns === 2 ? "@xs:grid @xs:grid-cols-2" : undefined}
          >
          {group.fields.map((field) => {
            const path = `${field.group}.${field.name}` as FieldPath<ProfileFormValues>;
            const inputId = `profile-${field.group}-${field.name}`;
            const error = getFieldError(form.formState.errors, field);
            const message = error?.message;
            const hasError = Boolean(message);
            const errorId = `${inputId}-error`;
            const descriptionId = `${inputId}-description`;
            const describedBy =
              [
                field.description && !hasError ? descriptionId : null,
                hasError ? errorId : null,
              ]
                .filter(Boolean)
                .join(" ") || undefined;

            return (
              <Field key={field.name} data-invalid={hasError || undefined}>
                <FieldLabel htmlFor={inputId}>{field.label}</FieldLabel>
                {field.multiline ? (
                  <Textarea
                    id={inputId}
                    rows={field.rows ?? 4}
                    placeholder={field.placeholder}
                    aria-invalid={hasError || undefined}
                    aria-describedby={describedBy}
                    className="text-xs"
                    {...form.register(path)}
                  />
                ) : (
                  <Input
                    id={inputId}
                    type={field.type ?? "text"}
                    placeholder={field.placeholder}
                    aria-invalid={hasError || undefined}
                    aria-describedby={describedBy}
                    className="text-xs"
                    {...form.register(path)}
                  />
                )}
                {field.description && !hasError && (
                  <FieldDescription id={descriptionId}>
                    {field.description}
                  </FieldDescription>
                )}
                {hasError && <FieldError id={errorId}>{message}</FieldError>}
              </Field>
            );
          })}
          </FieldGroup>
        </div>
      ))}
    </div>
  );
}