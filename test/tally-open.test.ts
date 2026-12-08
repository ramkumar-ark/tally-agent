import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const POWERSHELL = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
const WRAPPER = fileURLToPath(new URL("../scripts/tally-open/open-tally.sh", import.meta.url));

describe.skipIf(!existsSync(POWERSHELL))("tally-open offline self-test", () => {
  it("passes the PowerShell helper self-test", () => {
    const result = spawnSync("bash", [WRAPPER, "--self-test"], {
      encoding: "utf8",
      timeout: 120_000,
    });
    if (result.status !== 0) {
      console.error(result.stdout);
      console.error(result.stderr);
    }
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("SELFTEST_FAILED=0");
  });
});
