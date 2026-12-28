// =============================================================================
// components/audit/claim-form-helpers.ts
// Pure validation & phone formatting helpers for ClaimFormCta.
// =============================================================================

export interface ClaimFormValues {
  name: string;
  email: string;
  phone: string;
  company: string;
}

export type ClaimField = keyof ClaimFormValues;

export interface ClaimFormValidation {
  isValid: boolean;
  fieldErrors: Record<ClaimField, string | null>;
  missingLabels: string[];
  summaryMessage: string | null;
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function formatPhoneDisplay(raw: string): string {
  if (raw.startsWith("+")) return raw;
  const digits = digitsOnly(raw);
  if (digits.length === 0) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  if (digits.length <= 10)
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}

export function isValidPhone(value: string): boolean {
  if (!value.trim()) return false;
  if (value.startsWith("+")) {
    const digits = digitsOnly(value);
    return digits.length >= 7 && digits.length <= 15;
  }
  return digitsOnly(value).length === 10;
}

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function getClaimFormValidation(
  form: ClaimFormValues,
): ClaimFormValidation {
  const fieldErrors: Record<ClaimField, string | null> = {
    name: null,
    email: null,
    phone: null,
    company: null,
  };
  const missingLabels: string[] = [];

  if (!form.name.trim()) {
    fieldErrors.name = "Enter your full name.";
    missingLabels.push("Full Name");
  }

  if (!form.email.trim()) {
    fieldErrors.email = "Enter your work email.";
    missingLabels.push("Work Email");
  } else if (!isValidEmail(form.email)) {
    fieldErrors.email = "Enter a valid email address.";
    missingLabels.push("valid Work Email");
  }

  if (!form.phone.trim()) {
    fieldErrors.phone = "Enter a 10-digit phone number (e.g. (555) 123-4567).";
    missingLabels.push("Phone Number");
  } else if (!isValidPhone(form.phone)) {
    fieldErrors.phone =
      "Enter a valid 10-digit phone number (or international format starting with +).";
    missingLabels.push("valid Phone Number");
  }

  if (!form.company.trim()) {
    fieldErrors.company = "Enter your company or business name.";
    missingLabels.push("Company / Business Name");
  }

  const isValid = missingLabels.length === 0;
  const summaryMessage = isValid
    ? null
    : `To continue, please enter: ${missingLabels.join(", ")}.`;

  return {
    isValid,
    fieldErrors,
    missingLabels,
    summaryMessage,
  };
}
