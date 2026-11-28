import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  addEntry,
  compareSemver,
  compatibilityLine,
  cutRelease,
  isValidSemver,
  nextVersion,
  releaseNotes,
  updateManifest
} from "../tools/changelog.mjs";

const CLI_PATH = fileURLToPath(new URL("../tools/changelog.mjs", import.meta.url));
const BASE = "# Changelog\n\nIntro.\n\n## Unreleased\n\n## v0.1.0 - 2026-01-01\n\n### Fixed\n\n- old\n";

test("validates and compares strict SemVer numerically", () => {
  assert.equal(isValidSemver("0.1.0"), true);
  assert.equal(isValidSemver("1.10.2"), true);
  assert.equal(isValidSemver("01.0.0"), false);
  assert.equal(isValidSemver("1.0.0-rc.1"), false);
  assert.equal(isValidSemver("v1.0.0"), false);
  assert.ok(compareSemver("0.10.0", "0.2.0") > 0);
  assert.ok(compareSemver("0.1.0", "0.1.1") < 0);
  assert.equal(compareSemver("1.2.3", "1.2.3"), 0);
  assert.throws(() => compareSemver("1.0.0-rc.1", "1.0.0"));
});

test("adds entries to Unreleased in canonical section order", () => {
  let text = addEntry(BASE, "Fixed", "fix entry");
  text = addEntry(text, "Added", "feat entry");
  const unreleased = text.split("## v0.1.0")[0];
  assert.match(unreleased, /## Unreleased\n\n### Added\n\n- feat entry\n\n### Fixed\n\n- fix entry\n\n$/);
  assert.match(text, /## v0\.1\.0 - 2026-01-01\n\n### Fixed\n\n- old\n$/);
  assert.throws(() => addEntry(BASE, "Misc", "x"));
  assert.throws(() => addEntry(BASE, "Fixed", "a\nb"));
});

test("rejects malformed, duplicate Unreleased, or unknown sections", () => {
  assert.throws(() => addEntry(`${BASE.replace("## Unreleased\n", "## Unreleased\n\n### Fixed\n\n- a\n  - nested\n")}`, "Fixed", "b"));
  assert.throws(() => nextVersion(`${BASE}\n## Unreleased\n`, "0.1.0", "0.1.0"), /duplicate/);
  assert.throws(() => nextVersion(BASE.replace("## Unreleased\n", "## Unreleased\n\n### Unknown\n\n- item\n"), "0.1.0", "0.1.0"), /Unknown section/);
  assert.throws(() => nextVersion(BASE.replace("## Unreleased\n", "## Unreleased\n\n### Fixed\n\n-   \n"), "0.1.0", "0.1.0"), /empty entry/);
});

test("suggests SemVer from Unreleased sections", () => {
  assert.equal(nextVersion(addEntry(BASE, "Fixed", "f"), "0.1.0", "0.1.0"), "0.1.1");
  assert.equal(nextVersion(addEntry(BASE, "Added", "a"), "0.1.0", "0.1.0"), "0.2.0");
  assert.equal(nextVersion(addEntry(BASE, "Removed", "r"), "0.1.0", "0.1.0"), "0.2.0");
  assert.equal(nextVersion(addEntry(BASE, "Fixed", "BREAKING x"), "1.2.3", "1.2.3"), "2.0.0");
  assert.equal(nextVersion(addEntry(BASE, "Fixed", "f"), null, "0.1.0"), "0.1.0");
  assert.throws(() => nextVersion(BASE, "0.1.0", "0.1.0"));
  assert.throws(() => nextVersion(addEntry(BASE, "Fixed", "f"), "1.2.3-rc.1", "0.1.0"));
});

test("cuts a release, enforces monotonic SemVer and valid ISO date, and extracts notes", () => {
  const text = cutRelease(addEntry(BASE, "Fixed", "new fix"), "0.1.1", "2026-02-02");
  assert.match(text, /## Unreleased\n\n## v0\.1\.1 - 2026-02-02\n\n### Fixed\n\n- new fix\n\n## v0\.1\.0/);
  assert.equal(releaseNotes(text, "0.1.1"), "### Fixed\n\n- new fix\n");
  assert.throws(() => cutRelease(text, "0.1.2", "2026-02-02"), /empty/);
  assert.throws(() => cutRelease(addEntry(text, "Fixed", "x"), "0.1.0", "2026-02-02"), /exists/);
  assert.throws(() => cutRelease(addEntry(text, "Fixed", "x"), "0.0.9", "2026-02-02"), /greater than/);
  assert.throws(() => cutRelease(addEntry(text, "Fixed", "x"), "01.0.0", "2026-02-02"));
  assert.throws(() => cutRelease(addEntry(text, "Fixed", "x"), "0.1.2", "2026-02-30"), /ISO date/);
});

test("points the manifest download at the release tag and validates url", () => {
  const manifest = updateManifest({ version: "0.1.0", url: "https://github.com/o/r", download: "x" }, "0.2.0");
  assert.equal(manifest.version, "0.2.0");
  assert.equal(manifest.download, "https://github.com/o/r/releases/download/v0.2.0/module.zip");
  assert.throws(() => updateManifest({ version: "0.1.0" }, "0.2.0"), /https/);
});

test("records Foundry VTT compatibility in the released version and its notes", () => {
  const manifest = {
    compatibility: { minimum: "14", verified: "14.370" }
  };
  const line = compatibilityLine(manifest);
  assert.equal(line, "**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)");
  const text = cutRelease(addEntry(BASE, "Fixed", "new"), "0.1.1", "2026-02-02", line);
  assert.equal(releaseNotes(text, "0.1.1"), `${line}\n\n### Fixed\n\n- new\n`);
  assert.match(addEntry(text, "Added", "next"), /## Unreleased\n\n### Added\n\n- next\n\n## v0\.1\.1/);
  assert.throws(() => compatibilityLine({ compatibility: { minimum: "14" } }), /verified/);
});

test("CLI release does not mutate CHANGELOG.md when module.json is invalid", () => {
  const dir = mkdtempSync(join(tmpdir(), "lorekeeper-changelog-"));
  try {
    const initialChangelog = addEntry(BASE, "Fixed", "atomic test");
    writeFileSync(join(dir, "CHANGELOG.md"), initialChangelog);
    writeFileSync(join(dir, "module.json"), JSON.stringify({ version: "0.1.0", compatibility: { verified: "14.370" } }));
    assert.throws(() => execFileSync(process.execPath, [CLI_PATH, "release", "0.1.1", "2026-02-02"], { cwd: dir, stdio: "pipe" }));
    assert.equal(readFileSync(join(dir, "CHANGELOG.md"), "utf8"), initialChangelog);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
