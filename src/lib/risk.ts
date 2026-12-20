export type RiskLevel = "low" | "medium" | "high";

/**
 * Labels that must never be persisted or auto-filled without review:
 * credentials, government ids, payment data, health/EEO data, and answers
 * that are specific to one application (salary, authorization, consent).
 */
export const HIGH_RISK_PATTERN =
  /salary|compensation|sponsorship|authorization|visa|cover letter|motivation|privacy|terms|consent|password|passcode|one[- ]?time|\botp\b|security code|\bssn\b|social security|passport|national id|tax id|driver'?s? licen[cs]e|\bbank\b|routing|\biban\b|credit card|card number|\bcvv\b|\bcvc\b|date of birth|birth date|\bdob\b|gender|race|ethnicity|veteran|disability|marital|criminal|home address|street address|mailing address/;

/**
 * Sensitive labels the risk score does not rank as high but whose values must
 * still never leave the machine (standalone "Address", religion, sexual
 * orientation, age, nationality, photo...).
 */
const EXTRA_SENSITIVE_PATTERN =
  /\baddress\b|religio|sexual orientation|sexuality|nationality|citizenship|\bage\b|\bphoto\b|\bavatar\b|\bpicture\b|\bhealth\b|union member|marriage|\bspouse\b|relationship status|marital|immigration/;

const BENIGN_SENSITIVE_PATTERN = /e-?mail address|ip address|web address/g;

/**
 * True when a field's current value must be withheld from external prompts.
 * High-risk fields always qualify; the extra pattern catches sensitive labels
 * that `inferRiskLevel` leaves at low/medium.
 */
export function shouldWithholdFieldValue(
  label: string,
  context: string,
  riskLevel: RiskLevel,
): boolean {
  if (riskLevel === "high") return true;

  const combined = `${label} ${context}`
    .toLowerCase()
    .replace(BENIGN_SENSITIVE_PATTERN, " ");
  return EXTRA_SENSITIVE_PATTERN.test(combined);
}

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
