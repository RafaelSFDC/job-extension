import { describe, expect, it } from "vitest";

import { inferRiskLevel } from "./risk";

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
