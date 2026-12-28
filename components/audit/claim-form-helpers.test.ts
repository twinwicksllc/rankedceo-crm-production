import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatPhoneDisplay,
  getClaimFormValidation,
  isValidEmail,
  isValidPhone,
} from "./claim-form-helpers";

describe("claim-form-helpers", () => {
  it("explains missing Phone and Company when Name and Email are pre-filled", () => {
    const result = getClaimFormValidation({
      name: "Jane Doe",
      email: "jane@example.com",
      phone: "",
      company: "",
    });
    assert.equal(result.isValid, false);
    assert.deepEqual(result.missingLabels, [
      "Phone Number",
      "Company / Business Name",
    ]);
    assert.equal(
      result.summaryMessage,
      "To continue, please enter: Phone Number, Company / Business Name.",
    );
    assert.ok(result.fieldErrors.phone);
    assert.ok(result.fieldErrors.company);
    assert.equal(result.fieldErrors.name, null);
    assert.equal(result.fieldErrors.email, null);
  });

  it("explains partial phone numbers instead of disabling silently", () => {
    const result = getClaimFormValidation({
      name: "Jane Doe",
      email: "jane@example.com",
      phone: "(555) 123",
      company: "Acme Co",
    });
    assert.equal(result.isValid, false);
    assert.deepEqual(result.missingLabels, ["valid Phone Number"]);
    assert.match(result.fieldErrors.phone ?? "", /10-digit phone/i);
  });

  it("enables submission when all required fields are valid", () => {
    const result = getClaimFormValidation({
      name: "Jane Doe",
      email: "jane@example.com",
      phone: formatPhoneDisplay("5551234567"),
      company: "Acme Co",
    });
    assert.equal(result.isValid, true);
    assert.deepEqual(result.missingLabels, []);
    assert.equal(result.summaryMessage, null);
  });

  it("accepts international phone numbers starting with +", () => {
    assert.equal(isValidPhone("+44 20 7946 0958"), true);
    assert.equal(isValidPhone("+123"), false);
    assert.equal(isValidEmail("jane@example.com"), true);
    assert.equal(isValidEmail("not-an-email"), false);
  });
});
