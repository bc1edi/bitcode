import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeDependencies, renderDependencies } from "../scripts/mobile/dependencies.mjs";

test("the list of app dependencies is up to date", () => {
  const written = readFileSync(new URL("../docs/mobile-dependencies.md", import.meta.url), "utf8");
  assert.equal(written, renderDependencies(), "run node scripts/mobile/dependencies.mjs");
});

test("Gradle dependencies of the native module are found, tests excluded", () => {
  const gradle = 'dependencies {\n  implementation "com.squareup.okhttp3:okhttp:4.9.2"\n  testImplementation "junit:junit:4.13.2"\n}';
  assert.deepEqual(nativeDependencies(gradle), [{ name: "com.squareup.okhttp3:okhttp", version: "4.9.2" }]);
});
