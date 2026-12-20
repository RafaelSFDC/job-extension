import { cleanup, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";

import { EMPTY_PROFILE_FORM_VALUES, type ProfileFormValues } from "@/lib/profile-schema";
import { ProfileCompleteness } from "./profile-completeness";
import { ProfileFieldSet, type ProfileFieldGroupConfig } from "./profile-field-set";

afterEach(cleanup);

function Harness({ groups }: { groups: ProfileFieldGroupConfig[] }) {
  const form = useForm<ProfileFormValues>({
    defaultValues: EMPTY_PROFILE_FORM_VALUES,
  });
  return <ProfileFieldSet form={form} groups={groups} />;
}

const cityGroup: ProfileFieldGroupConfig = {
  id: "structured",
  columns: 2,
  fields: [{ group: "structuredProfile", name: "city", label: "City" }],
};

describe("ProfileFieldSet grid", () => {
  it("resolves the two-column query against an ancestor container", () => {
    render(<Harness groups={[cityGroup]} />);

    const input = screen.getByLabelText("City");
    const fieldGroup = input.closest('[data-slot="field-group"]') as HTMLElement;
    const container = fieldGroup.parentElement as HTMLElement;

    // The grid class must live on the field group, resolved against the
    // wrapper: an element is never its own container query target.
    expect(container.className).toContain("@container");
    expect(fieldGroup.className).toContain("@xs:grid");
    expect(fieldGroup.parentElement).toBe(container);
  });

  it("leaves single-column groups as a plain stack", () => {
    render(<Harness groups={[{ ...cityGroup, columns: 1 }]} />);

    const input = screen.getByLabelText("City");
    const fieldGroup = input.closest('[data-slot="field-group"]') as HTMLElement;
    expect(fieldGroup.className).not.toContain("@xs:grid");
  });
});

describe("ProfileCompleteness", () => {
  it("uses a container breakpoint the widget can reach", () => {
    const { container } = render(
      <ProfileCompleteness
        sections={[
          { id: "a", label: "Identity", done: true, hint: "" },
          { id: "b", label: "Contact", done: false, hint: "" },
        ]}
      />,
    );

    const list = container.querySelector("ul");
    expect(list?.className).toContain("@xs:grid-cols-3");
    expect(list?.className).not.toContain("@lg:grid-cols-3");
  });
});
