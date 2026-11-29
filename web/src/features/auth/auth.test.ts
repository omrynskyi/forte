import assert from "node:assert/strict";
import { test } from "node:test";

import { groupDevUsers, type DevUser } from "./dev-groups.ts";
import { loginHref, NEXT_TTL_MS, rememberNext, safeNext, takeRememberedNext } from "./redirect.ts";

test("safeNext accepts same-origin relative paths", () => {
  assert.equal(safeNext("/me"), "/me");
  assert.equal(safeNext("/me/hours?week=2026-11-23#top"), "/me/hours?week=2026-11-23#top");
});

test("safeNext rejects anything else", () => {
  for (const bad of [
    null,
    undefined,
    "",
    "me",
    "//evil.com",
    "//evil.com/x",
    "/\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "/\nfoo",
    "/a\tb",
    " /me",
  ]) {
    assert.equal(safeNext(bad), null, String(bad));
  }
});

test("loginHref keeps only a safe next", () => {
  assert.equal(loginHref(), "/login");
  assert.equal(loginHref("//evil.com"), "/login");
  assert.equal(loginHref("/me/hours?w=1"), "/login?next=%2Fme%2Fhours%3Fw%3D1");
});

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("remembered next round-trips once, then clears", () => {
  const s = memoryStorage();
  rememberNext("/me/hours", 1000, s);
  assert.equal(takeRememberedNext(2000, s), "/me/hours");
  assert.equal(takeRememberedNext(2000, s), null);
});

test("remembered next expires and ignores unsafe values", () => {
  const s = memoryStorage();
  rememberNext("/me", 0, s);
  assert.equal(takeRememberedNext(NEXT_TTL_MS + 1, s), null);
  s.setItem("forte:next", JSON.stringify({ next: "//evil.com", at: 0 }));
  assert.equal(takeRememberedNext(1, s), null);
  s.setItem("forte:next", "not json");
  assert.equal(takeRememberedNext(1, s), null);
  rememberNext("//evil.com", 0, s);
  assert.equal(takeRememberedNext(1, s), null);
});

test("groupDevUsers orders groups, sorts names and skips empty/removed", () => {
  const u = (display_name: string, role: DevUser["role"], status: DevUser["status"]): DevUser => ({
    email: `${display_name.toLowerCase()}@example.test`,
    display_name,
    role,
    status,
  });
  const groups = groupDevUsers([
    u("Zed", "employee", "active"),
    u("Amy", "employee", "active"),
    u("Old", "employee", "former"),
    u("Isa", "admin", "active"),
    u("New", "employee", "invited"),
    u("Gone", "employee", "removed"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.title, g.users.map((x) => x.display_name)]),
    [
      ["Admin", ["Isa"]],
      ["Employee", ["Amy", "Zed"]],
      ["Invited", ["New"]],
      ["Former employee", ["Old"]],
    ],
  );
});
