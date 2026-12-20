import { describe, expect, it } from "vitest";

import { inferRiskLevel, shouldWithholdFieldValue } from "./risk";

describe("inferRiskLevel", () => {
  it("marks application-specific and sensitive answers as high", () => {
    expect(inferRiskLevel("Expected salary", "", "text")).toBe("high");
    expect(inferRiskLevel("Do you require sponsorship?", "", "radio")).toBe("high");
    expect(inferRiskLevel("Home address", "", "text")).toBe("high");
    expect(inferRiskLevel("Social Security Number", "", "text")).toBe("high");
    expect(inferRiskLevel("Date of birth", "", "text")).toBe("high");
    expect(inferRiskLevel("Password", "", "password")).toBe("high");
    expect(inferRiskLevel("I agree to the privacy policy", "", "checkbox")).toBe("high");
  });

  it("marks supplying context as medium", () => {
    expect(inferRiskLevel("Notice period", "", "text")).toBe("medium");
    expect(inferRiskLevel("Years of experience", "", "text")).toBe("medium");
    expect(inferRiskLevel("Education level", "", "select")).toBe("medium");
  });

  it("leaves ordinary fields low", () => {
    expect(inferRiskLevel("Full name", "", "text")).toBe("low");
    expect(inferRiskLevel("LinkedIn", "", "url")).toBe("low");
  });

  it("uses the context text too", () => {
    expect(inferRiskLevel("Additional info", "Visa sponsorship required?", "text")).toBe(
      "high",
    );
  });
});

describe("shouldWithholdFieldValue", () => {
  it("withholds every high-risk value", () => {
    expect(shouldWithholdFieldValue("Expected salary", "", "high")).toBe(true);
    expect(shouldWithholdFieldValue("Social Security Number", "", "high")).toBe(true);
  });

  it("withholds sensitive labels the risk score leaves at low", () => {
    expect(inferRiskLevel("Address", "", "text")).toBe("low");
    expect(shouldWithholdFieldValue("Address", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Religion", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Sexual orientation", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Age", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Nationality", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Marriage status", "", "low")).toBe(true);
    expect(shouldWithholdFieldValue("Avatar", "", "low")).toBe(true);
  });

  it("does not withhold ordinary look-alikes", () => {
    expect(shouldWithholdFieldValue("Credit union", "", "low")).toBe(false);
    expect(shouldWithholdFieldValue("Years of experience", "", "medium")).toBe(false);
  });

  it("keeps ordinary contact values", () => {
    expect(shouldWithholdFieldValue("Email address", "", "low")).toBe(false);
    expect(shouldWithholdFieldValue("Full name", "", "low")).toBe(false);
    expect(shouldWithholdFieldValue("LinkedIn", "", "low")).toBe(false);
  });
});
