# Opening TallyPrime deterministically

`scripts/tally-open/` opens a TallyPrime company directly from its data folder
and sets the financial period, with no LLM in the loop. It is the deterministic
sibling of the `tally-prime-company-session` skill (which drives the same
primitives through `scripts/tally-ui.ps1`).

There are two ways in:

- **From WSL:** `scripts/tally-open/open-tally.sh` (a thin wrapper that copies
  the PowerShell files to the Windows temp directory and calls
  `powershell.exe` by full path).
- **From Windows PowerShell 5.1:** `scripts/tally-open/open-tally.ps1`.

## Usage

```powershell
# Windows PowerShell 5.1
.\open-tally.ps1 -DataPath 'F:\CEE YESS AND CO\TALLY DATA\SJ INFRA\FY 25-26' `
                 -From 20250401 -To 20260331 -CompanyName 'SJ Infra (FY 25-26)'
```

```bash
# WSL; /mnt/... data paths are translated to their Windows form automatically
scripts/tally-open/open-tally.sh \
    -DataPath '/mnt/f/CEE YESS AND CO/TALLY DATA/SJ INFRA/FY 25-26' \
    -From 20250401 -To 20260331 -CompanyName 'SJ Infra (FY 25-26)'
```

Inputs:

| Parameter | Meaning |
|---|---|
| `-DataPath` | The company-data folder that contains the digit-named company folder(s). Required. |
| `-From` / `-To` | Period bounds. `YYYYMMDD`, `YYYY-MM-DD` or `DD-MM-YYYY`. Required; a reversed range is refused. |
| `-CompanyNumber` | The digit-named company folder. Omitted when the data folder holds exactly one; more than one without this is an ambiguity error. `10007` matches `010007`. |
| `-CompanyName` | Expected display name for gateway verification. Without it only "some company loaded" is checked. |
| `-TallyExe` / `-TallyIni` | Override the executable and `tally.ini` (`tally.ini` defaults to the one next to `tally.exe`). |
| `-Port` | XML gateway port (default `9000`). |
| `-WindowTimeoutSec` / `-GatewayTimeoutSec` / `-LoginTimeoutSec` | Bound every wait (defaults 60/60/30 seconds). |
| `-PromptForCredentials` | Prompt securely for any missing credential instead of reading only the environment. |
| `-KeepIniBackup` | Keep `tally.ini.bak-<timestamp>` instead of deleting it after a successful restore. |

### Credentials

A secured company signs in from `TALLY_USERNAME` / `TALLY_PASSWORD`, or from an
interactive secure prompt with `-PromptForCredentials`. Credentials are never
written to disk, logs, or screenshot file names. Supply them only at run time.

## What a run does

Each step prints `STEP=<name>` so an automated caller can see how far it got.

1. Validates the period range and data folder; resolves `tally.exe` and `tally.ini`.
2. Refuses to run if TallyPrime is already running.
3. Discovers the digit-named company folder(s) and selects one (or refuses ambiguity).
4. Backs up `tally.ini` to `tally.ini.bak-<timestamp>` and points `Data=` at the data folder.
5. Launches `tally.exe /NOINILOAD /LOAD:<number> /TDL:<period-set.tdl> /SETVAR:... /PREACTION:CALL:TallyOpenSetPeriod`.
6. Waits (bounded) for the window, then signs the company in if a login is needed.
7. Waits (bounded) for the port-9000 gateway and the target company.
8. Verifies the period on screen (OCR of `CURRENT PERIOD`); if the TDL did not
   take, falls back to the Alt+F2 keystroke flow and verifies again.
9. **Always** restores `tally.ini`, even on failure.

On any failure it prints `ERROR=<step message>`, saves one diagnostic screenshot
(`SCREENSHOT=<path>`, timestamp-only file name), stops **only** the process it
launched, and exits non-zero. On success it prints `RESULT=ok`,
`PERIOD_VERIFIED=<line>`, and leaves TallyPrime running at the requested period.

## Offline tests

`self-test.ps1` needs no Tally: it covers date parsing, range validation,
company-folder discovery and ambiguity refusal, `tally.ini` get/set/
backup/restore on a fake ini, and command-line assembly (including a spaced TDL
path). Run it through the wrapper:

```bash
scripts/tally-open/open-tally.sh --self-test   # prints SELFTEST_PASSED=N SELFTEST_FAILED=0
```

`test/tally-open.test.ts` invokes that self-test from vitest (and skips itself
when Windows PowerShell is not present).

## Module layout and extension points

`TallyOpen.psm1` holds every reusable piece as a function, so a later action can
reuse them without rewriting the flow:

- preflight: `Assert-TallyNotRunning`, `Find-CompanyFolders`, `Select-CompanyFolder`
- ini handling: `Backup-TallyIni`, `Set-TallyIniValue`, `Restore-TallyIni`
- launch: `New-TallyLaunchArguments`, `Start-TallyProcess`, `Wait-TallyWindow`
- login: `Send-TallyLogin`, `Set-TallyPeriodByKeys`
- readiness/verification: `Wait-TallyGateway`, `Wait-TallyCompanyLoaded`,
  `Get-TallyCompaniesXml`, `Test-TallyPeriodFromScreenshot`
- screening: `Save-TallyScreenshot`, `Get-OcrText`

**Planned extensions** (not implemented here): a *restore-backup* action and an
*open-restored-backup* action. Both should be added as new `ps1` entry points on
top of the same module — restore-backup using its own backup tooling, then
open-restored-backup reusing the preflight, ini backup/restore, launch, login,
readiness and verification functions above. `open-tally.ps1` is the model for
that shape: one action composed from module functions.

## Live-check results

These are the research report section 7 checks, to be filled in against a live
TallyPrime on SJ Infra (FY 25-26, period 01-04-2025 to 31-03-2026) once the
machine is free:

| Check | Result |
|---|---|
| 1. `/LOAD` + `Data=` opens SJ Infra (padding of the company number) | pending live run |
| 2. Undocumented `/path:` switch (could drop ini mutation) | pending live run |
| 3. Login dialog under `/LOAD` + SendKeys credentials land | pending live run |
| 5. Period read-back verification | pending live run (OCR interim) |
| 6. Period persistence via `TallySav.Cfg` | pending live run |

Check 4 (auto-login scope) and checks 7–9 (folder ambiguity, UIA tree, edition)
are covered offline or out of scope for this v1.
