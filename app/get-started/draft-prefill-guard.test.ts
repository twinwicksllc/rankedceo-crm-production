import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DRAFT_MAX_AGE_MS,
  evaluateDraftPrefill,
  getOnboardingDraftStorageKey,
  isDraftBusinessCompatibleWithAudit,
  shouldApplySessionDraftPrefill,
} from "./draft-prefill-guard";

// ---------------------------------------------------------------------------
// Storage key scoping
// ---------------------------------------------------------------------------

test("getOnboardingDraftStorageKey: scopes by auditId or direct", () => {
  assert.equal(
    getOnboardingDraftStorageKey("audit-123"),
    "waas_onboarding_draft:audit:audit-123",
  );
  assert.equal(
    getOnboardingDraftStorageKey("  audit-456  "),
    "waas_onboarding_draft:audit:audit-456",
  );
  assert.equal(getOnboardingDraftStorageKey(null), "waas_onboarding_draft:direct");
  assert.equal(getOnboardingDraftStorageKey(""), "waas_onboarding_draft:direct");
});

// ---------------------------------------------------------------------------
// Fallback business matcher
// ---------------------------------------------------------------------------

test("isDraftBusinessCompatibleWithAudit: matches normalized names and domains", () => {
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Twin Wicks LLC", {
      auditedName: "Twin Wicks",
      targetUrl: "https://twin-wicks.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Twin Wicks", {
      auditedName: null,
      targetUrl: "https://www.twin-wicks.com/",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Twin Wicks LLC", {
      auditedName: "Acme Plumbing Co.",
      targetUrl: "https://acmeplumbing.com",
    }),
    false,
  );
});

test("isDraftBusinessCompatibleWithAudit: rejects bare trade words, single-token partials, and generic-only overlaps", () => {
  const acmePlumbing = {
    auditedName: "Acme Plumbing",
    targetUrl: "https://acmeplumbing.com",
  };

  assert.equal(
    isDraftBusinessCompatibleWithAudit("Plumbing", acmePlumbing),
    false,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme", acmePlumbing),
    false,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("The Plumbing", acmePlumbing),
    false,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Plumbing Services", {
      auditedName: "Acme Plumbing Services",
      targetUrl: "https://acmeplumbingservices.com",
    }),
    false,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Bob's", {
      auditedName: "Bob's Plumbing",
      targetUrl: "https://bobsplumbing.com",
    }),
    false,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme Plumbing", {
      auditedName: "Acme Roofing",
      targetUrl: "https://acmeroofing.com",
    }),
    false,
  );
});

test("isDraftBusinessCompatibleWithAudit: still matches genuine same-business variants", () => {
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme Plumbing LLC", {
      auditedName: "Acme Plumbing Co.",
      targetUrl: "https://acmeplumbing.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme Plumbing", {
      auditedName: "Acme Plumbing & Heating",
      targetUrl: "https://acmeplumbingheating.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme Plumbing Services LLC", {
      auditedName: "Acme Plumbing",
      targetUrl: "https://acmeplumbing.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("The Acme Plumbing", {
      auditedName: "Acme Plumbing",
      targetUrl: "https://acmeplumbing.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Bob's Plumbing", {
      auditedName: "Bobs Plumbing LLC",
      targetUrl: "https://bobsplumbing.com",
    }),
    true,
  );
  assert.equal(
    isDraftBusinessCompatibleWithAudit("Acme Plumbing", {
      auditedName: null,
      targetUrl: "https://acmeplumbing.com",
    }),
    true,
  );
});

// ---------------------------------------------------------------------------
// Cross-business / cross-audit contamination blocking
// ---------------------------------------------------------------------------

test("blocks previous-session draft from a different business on an audit arrival", () => {
  // Live production bug: Twin Wicks draft from a previous session must NOT
  // pre-fill when arriving via another business's audit link.
  const twinWicksDraft = {
    legal_name: "Twin Wicks",
    email: "owner@twin-wicks.com",
    city: "Austin",
    auditId: null,
    savedAt: 1_000_000,
  };

  const decision = evaluateDraftPrefill(twinWicksDraft, {
    auditId: "audit-acme-99",
    auditedIdentity: {
      auditedName: "Acme Plumbing",
      targetUrl: "https://acmeplumbing.com",
    },
    now: 1_005_000,
  });

  assert.deepEqual(decision, { allow: false, reason: "different_business" });
});

test("fails closed on unlinked previous-session draft while audit identity is not yet loaded", () => {
  const decision = evaluateDraftPrefill(
    {
      legal_name: "Twin Wicks",
      email: "owner@twin-wicks.com",
      city: "Austin",
      auditId: null,
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-acme-99",
      auditedIdentity: null,
      now: 1_005_000,
    },
  );

  assert.deepEqual(decision, {
    allow: false,
    reason: "awaiting_audit_identity",
  });
});

test("blocks draft saved under audit A when arriving with audit B", () => {
  const decision = evaluateDraftPrefill(
    {
      legal_name: "Twin Wicks",
      email: "owner@twin-wicks.com",
      city: "Austin",
      auditId: "audit-twin-wicks",
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-other-biz",
      auditedIdentity: {
        auditedName: "Other Biz",
        targetUrl: "https://otherbiz.com",
      },
      now: 1_005_000,
    },
  );

  assert.deepEqual(decision, { allow: false, reason: "different_audit" });
});

test("blocks audit-linked draft from bleeding into a fresh direct /get-started arrival", () => {
  const decision = evaluateDraftPrefill(
    {
      legal_name: "Twin Wicks",
      email: "owner@twin-wicks.com",
      city: "Austin",
      auditId: "audit-twin-wicks",
      savedAt: 1_000_000,
    },
    {
      auditId: null,
      sessionId: "session-new",
      now: 1_005_000,
    },
  );

  assert.deepEqual(decision, { allow: false, reason: "different_audit" });
});

test("blocks direct draft from a different browser session", () => {
  const decision = evaluateDraftPrefill(
    {
      legal_name: "Twin Wicks",
      email: "owner@twin-wicks.com",
      city: "Austin",
      auditId: null,
      sessionId: "session-old",
      savedAt: 1_000_000,
    },
    {
      auditId: null,
      sessionId: "session-new",
      now: 1_005_000,
    },
  );

  assert.deepEqual(decision, { allow: false, reason: "different_session" });
});

test("blocks completed and expired drafts", () => {
  const completedDecision = evaluateDraftPrefill(
    {
      legal_name: "Acme Plumbing",
      auditId: "audit-acme",
      completed: true,
      savedAt: 1_000_000,
    },
    { auditId: "audit-acme", now: 1_005_000 },
  );
  assert.deepEqual(completedDecision, {
    allow: false,
    reason: "completed_draft",
  });

  const expiredDecision = evaluateDraftPrefill(
    {
      legal_name: "Acme Plumbing",
      auditId: "audit-acme",
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-acme",
      now: 1_000_000 + DEFAULT_DRAFT_MAX_AGE_MS + 1,
    },
  );
  assert.deepEqual(expiredDecision, { allow: false, reason: "expired_draft" });
});

// ---------------------------------------------------------------------------
// Legitimate same-business draft recovery
// ---------------------------------------------------------------------------

test("allows resuming same audit-linked onboarding for the same business", () => {
  const allowed = shouldApplySessionDraftPrefill(
    {
      legal_name: "Acme Plumbing LLC",
      email: "hello@acmeplumbing.com",
      city: "Dallas",
      auditId: "audit-acme",
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-acme",
      auditedIdentity: {
        auditedName: "Acme Plumbing",
        targetUrl: "https://acmeplumbing.com",
      },
      now: 1_005_000,
    },
  );

  assert.equal(allowed, true);
});

test("allows unlinked draft onto audit arrival only when confirmed same business", () => {
  const allowed = shouldApplySessionDraftPrefill(
    {
      legal_name: "Acme Plumbing",
      email: "hello@acmeplumbing.com",
      city: "Dallas",
      auditId: null,
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-acme",
      auditedIdentity: {
        auditedName: "Acme Plumbing",
        targetUrl: "https://acmeplumbing.com",
      },
      now: 1_005_000,
    },
  );

  assert.equal(allowed, true);
});

test("allows resuming direct onboarding within the same session", () => {
  const allowed = shouldApplySessionDraftPrefill(
    {
      legal_name: "New Bakery",
      email: "hi@newbakery.com",
      city: "Denver",
      auditId: null,
      sessionId: "session-current",
      savedAt: 1_000_000,
    },
    {
      auditId: null,
      sessionId: "session-current",
      now: 1_005_000,
    },
  );

  assert.equal(allowed, true);
});

test("delegates business matching to injected PR #376 matcher when provided", () => {
  let calledWith: [string, unknown] | null = null;
  const customMatcher = (name: string, identity: unknown) => {
    calledWith = [name, identity];
    return false;
  };

  const decision = evaluateDraftPrefill(
    {
      legal_name: "Twin Wicks",
      auditId: "audit-1",
      savedAt: 1_000_000,
    },
    {
      auditId: "audit-1",
      auditedIdentity: { auditedName: "Twin Wicks", targetUrl: "https://twin-wicks.com" },
      now: 1_005_000,
    },
    customMatcher,
  );

  assert.ok(calledWith);
  assert.deepEqual(decision, { allow: false, reason: "different_business" });
});
