export type RiskLevel = "low" | "medium" | "high";

/**
 * Labels that must never be persisted or auto-filled without review:
 * credentials, government ids, payment data, health/EEO data, and answers
 * that are specific to one application (salary, authorization, consent).
 */
export const HIGH_RISK_PATTERN =
  /salary|compensation|sponsorship|authorization|visa|cover letter|motivation|privacy|terms|consent|password|passcode|one[- ]?time|\botp\b|security code|\bssn\b|social security|passport|national id|tax id|driver'?s? licen[cs]e|\bbank\b|routing|\biban\b|credit card|card number|\bcvv\b|\bcvc\b|date of birth|birth date|\bdob\b|gender|race|ethnicity|veteran|disability|marital|criminal|home address|street address|mailing address/;

export function inferRiskLevel(
  label: string,
  context: string,
  fieldType: string,
): RiskLevel {
  const combined = `${label} ${context} ${fieldType}`.toLowerCase();

  if (HIGH_RISK_PATTERN.test(combined)) {
    return "high";
  }

  if (/location|experience|education|start date|notice/.test(combined)) {
    return "medium";
  }

  return "low";
}
