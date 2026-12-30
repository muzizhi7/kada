import assert from "node:assert/strict";
import { test } from "node:test";
import { readRoute, routeHash } from "../ui/src/navigation.js";

test("management tabs survive refresh without retaining a previous project URL", () => {
  const capsule = "2502ac42bea660f9";
  assert.deepEqual(readRoute(routeHash("projects", capsule)), { tab: "projects", selectedProject: "capsule:" + capsule });
  for (const tab of ["home", "connect", "me", "inbox", "playbooks", "chat", "updates"] as const) {
    assert.deepEqual(readRoute(routeHash(tab, capsule)), { tab, selectedProject: "" });
  }
  assert.equal(routeHash("connect", capsule), "#connect");
  assert.deepEqual(readRoute("#connect/" + capsule), { tab: "connect", selectedProject: "capsule:" + capsule });
  assert.equal(routeHash("updates", undefined, true), "#model");
  assert.equal(readRoute("#model").tab, "updates");
  assert.equal(routeHash("updates"), "#settings");
});

test("only opaque progress identifiers can form project links", () => {
  for (const value of ["/Users/test/project", "C:\\Work\\Demo", "Ada", "0123456789abcdef#settings"]) {
    assert.equal(routeHash("projects", value), "#projects");
    assert.equal(readRoute("#projects/" + value).selectedProject, "");
    assert.equal(readRoute("#connect/" + value).selectedProject, "");
  }
  assert.equal(readRoute("#projects").tab, "projects");
});
