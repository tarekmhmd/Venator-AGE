# VENATOR — Windows Code Signing & Verification Guide (Gate 2)

## Current Status

- **Signing Pipeline:** Already wired in [scripts/build-desktop-artifact.ts](../../scripts/build-desktop-artifact.ts) (`AzureTrustedSigningOptionsConfig`, lines 1642–1655; `winConfig.azureSignOptions`, lines 3042–3044; `signExts: [".node", ".dll"]`, line 3038) and [.github/workflows/release-desktop.yml](../../.github/workflows/release-desktop.yml) (lines 612–674).
- **Repository Credentials (`tarekmhmd/Venator-AGE`):** **Not configured** (`gh secret list` reports 0 secrets).
- **Current Build Output Status:** **UNSIGNED (`NotSigned`)**. All local and CI release-candidate builds explicitly record `Get-AuthenticodeSignature` status in `lifecycle-report.json` so unsigned builds are never misreported as signed.

---

## Supported Signing Mechanism: Microsoft Azure Trusted Signing

`scripts/build-desktop-artifact.ts` supports `--signed` on Windows via `electron-builder`'s native `azureSignOptions` (on Windows hosts) and `jsign` (`scripts/lib/windows-jsign.ts`) on non-Windows hosts.

When `--signed` is passed, electron-builder signs:

1. `VENATOR.exe` (and `VENATOR (Beta).exe` on pre-1.0 builds)
2. All unpacked native modules (`.node`, `.dll`) inside `resources/app.asar.unpacked` and `resources/server.asar.unpacked` (including `koffi.node`, `node-pty`, `fff_c.dll`, `@transcribe-cpp`, and `t3-resource-monitor.exe`)
3. The final NSIS installer (`VENATOR-<version>-<arch>.exe`)

Default digest and timestamping (RFC 3161):

- `AZURE_TRUSTED_SIGNING_FILE_DIGEST`: `SHA256`
- `AZURE_TRUSTED_SIGNING_TIMESTAMP_DIGEST`: `SHA256`
- `AZURE_TRUSTED_SIGNING_TIMESTAMP_RFC3161`: Microsoft Trusted Signing RFC 3161 timestamp server (configured by default in `AzureTrustedSigningOptionsConfig`)

---

## Owner Actions Required to Close Gate 2

To produce a signed production V1.0.0 release without SmartScreen / Smart App Control warnings, the project owner must provision an Azure Trusted Signing account and add these **7 GitHub Actions secrets** to `tarekmhmd/Venator-AGE`:

| Secret Name                                      | Purpose                                                                                               |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `AZURE_TENANT_ID`                                | Microsoft Entra ID tenant ID                                                                          |
| `AZURE_CLIENT_ID`                                | App registration / service principal client ID with `Trusted Signing Certificate Profile Signer` role |
| `AZURE_CLIENT_SECRET`                            | Service principal client secret (or OIDC federated credential if migrated)                            |
| `AZURE_TRUSTED_SIGNING_ENDPOINT`                 | Regional Trusted Signing endpoint URL (e.g. `https://eus.codesigning.azure.net`)                      |
| `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`             | Azure Trusted Signing account name                                                                    |
| `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME` | Public Trust certificate profile name                                                                 |
| `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME`           | Exact `CN=...` publisher subject matching the validated identity                                      |

---

## Post-Signing Verification Checklist (Production Candidate)

After provisioning credentials and running `node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64 --signed`:

```powershell
$sig = Get-AuthenticodeSignature "VENATOR-1.0.0-x64.exe"
$sig | Format-List Status, StatusMessage, SignerCertificate, TimeStamperCertificate
```

Confirm all four assertions before publishing:

1. `Status` is `Valid` (never `NotSigned` or `UnknownError`).
2. `SignerCertificate.Subject` matches the expected VENATOR publisher identity.
3. `TimeStamperCertificate` is non-null (RFC 3161 timestamp present so the signature remains valid after certificate rotation).
4. Installed `VENATOR.exe` and unpacked `.node`/`.dll` binaries inside `Programs\t3code` also return `Status = Valid`.
