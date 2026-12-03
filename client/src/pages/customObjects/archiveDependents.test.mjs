import assert from "node:assert/strict";
import test from "node:test";
import {
  archiveCascadeBody,
  archiveDependentsBlocked,
  archiveDependentsFromError,
} from "./archiveDependents.js";

test("only structured dependent previews are treated as archive confirmations", () => {
  const details = { code: "REQUIRED_DEPENDENTS", cascade_token: "token", total: 2, groups: [], blockers: [] };
  assert.equal(archiveDependentsFromError({ details }), details);
  assert.equal(archiveDependentsFromError({ details: { code: "REQUIRED_RELATIONSHIP" } }), null);
  assert.equal(archiveDependentsFromError(new Error("x")), null);
});

test("the confirmed retry carries the reviewed token and blocked previews never confirm", () => {
  const details = { code: "REQUIRED_DEPENDENTS", cascade_token: "token", blockers: [] };
  assert.deepEqual(archiveCascadeBody("", null), { archive_reason: null });
  assert.deepEqual(archiveCascadeBody("Closed", details), {
    archive_reason: "Closed", confirm_cascade: true, cascade_token: "token",
  });
  const blocked = { code: "REQUIRED_DEPENDENTS_BLOCKED", blockers: [{ type: "core_record" }] };
  assert.equal(archiveDependentsBlocked(blocked), true);
  assert.deepEqual(archiveCascadeBody(null, blocked), { archive_reason: null });
});
