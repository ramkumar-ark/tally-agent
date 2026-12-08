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
| `-TallyExe` | Override the TallyPrime executable. |
| `-Port` | XML gateway port (default `9000`). |
| `-WindowTimeoutSec` / `-GatewayTimeoutSec` / `-LoginTimeoutSec` | Bound every wait (defaults 60/60/30 seconds). |
| `-PromptForCredentials` | Prompt securely for any missing credential instead of reading only the environment. |

### Credentials

A secured company signs in from `TALLY_USERNAME` / `TALLY_PASSWORD`, or from an
interactive secure prompt with `-PromptForCredentials`. Credentials are never
written to disk, logs, or screenshot file names. Supply them only at run time.

## What a run does

Each step prints `STEP=<name>` so an automated caller can see how far it got.

1. Validates the period range and data folder; resolves `tally.exe`.
2. Refuses to run if TallyPrime is already running.
3. Discovers the digit-named company folder(s) and selects one (or refuses ambiguity).
4. Launches with `/path:"<data folder>"` so TallyPrime reads the requested data folder directly; `tally.ini` is never modified.
5. Launches `tally.exe /NOINILOAD /LOAD:<number> /TDL:<period-set.tdl> /SETVAR:... /PREACTION:CALL:TallyOpenSetPeriod`.
6. Waits (bounded) for the window, dismisses a startup TDL warning if one appears, then signs the company in if a login is needed.
7. Waits (bounded) for the port-9000 gateway and the target company.
8. Verifies the period on screen (OCR of `CURRENT PERIOD`); if the TDL did not
   take, falls back to the Alt+F2 keystroke flow and verifies again.
9. Leaves `tally.ini` untouched (`INI_UNTOUCHED=yes`).

On any failure it prints `ERROR=<step message>`, saves one diagnostic screenshot
(`SCREENSHOT=<path>`, timestamp-only file name), stops **only** the process it
launched, and exits non-zero. On success it prints `RESULT=ok`,
`PERIOD_VERIFIED=yes`, `PERIOD_SCREENSHOT=<path>`, and leaves TallyPrime
running at the requested period.

The period TDL is deliberately tiny, but TDL function bodies must be numbered
statements (`10 : Set : SVFromDate : $$Date:@@PeriodFrom`); an unlabelled body
makes TallyPrime reject the file, show a "TDLs that have errors" warning, and
skip `/PREACTION`. The script also detects that startup warning by OCR and
dismisses it, but a malformed TDL is the operator's to fix.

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

These are the research report section 7 checks, run live against TallyPrime on
SJ Infra (FY 25-26, period 01-04-2025 to 31-03-2026) on 2026-12-08:

| Check | Result |
|---|---|
| 1. `/LOAD` + `Data=` opens SJ Infra (padding of the company number) | **Works.** `/LOAD:010007` (the folder name verbatim, no padding change) with `Data=` pointing at `...\\SJ INFRA\\FY 25-26` loaded `SJ Infra (FY 25-26)`. |
| 2. Undocumented `/path:` switch (could drop ini mutation) | **Works when quoted, and adopted.** `tally.exe /NOINILOAD /LOAD:010007 "/path:F:\\...\\FY 25-26"` loaded SJ Infra while `tally.ini`'s `Data=` pointed elsewhere. An unquoted path truncates at the first space. The script now always launches this way and never modifies `tally.ini` (the earlier ini-backup route also worked, but a running Tally rewrites `Data=` when it exits, so restoring while it stays open did not hold). |
| 3. Login dialog under `/LOAD` + SendKeys credentials land | **Works.** The Company Login box appears with the company name; username + ENTER moves focus to Password; password + ENTER signs in. The end-to-end script did both unattended (credentials supplied at run time only). |
| 5. Period read-back verification | **Works via OCR.** The TDL (`/TDL` + `/SETVAR` + `/PREACTION:CALL:TallyOpenSetPeriod`) set `CURRENT PERIOD` to `1-Apr-25 to 31-Mar-26`, and the OCR check of that line verified it. The initial TDL was rejected until its function body was numbered and a `[System: Formula]` mapping added. |
| 6. Period persistence via `TallySav.Cfg` | **Does not persist.** Relaunching with `/NOINILOAD /LOAD:010007` but no TDL opened the stored latest year (`1-Apr-26 to 31-Mar-27`), so the TDL must run on every launch (which the script always does). |

Check 4 (auto-login scope) and checks 7–9 (folder ambiguity, UIA tree, edition)
are covered offline or out of scope for this v1.
