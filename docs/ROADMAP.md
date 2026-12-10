# AI Shield AV roadmap

Where AI Shield AV is going, in what order, and why. Update it when a phase
starts, finishes or changes.

## Strategy

AI Shield AV serves two audiences: **home users** and **GSM / phone-repair
technicians**. Technicians run flashing, unlock and box tools that other
antivirus products flag or delete, and nobody serves them well. That is the
beachhead.

"Best antivirus in the world" is measured by independent labs (AV-TEST,
AV-Comparatives, SE Labs). Getting there needs a detection engine far stronger
than ClamAV alone, a malware-research pipeline, a signed kernel driver and
Microsoft Virus Initiative (MVI) membership: a multi-year path. So:

1. Be the clear No. 1 for phone-repair technicians.
2. Measure detection and false positives with real numbers every release.
3. Use that base to grow into the general market and lab certification.

Facts that shape the order:

- ClamAV caught about 60% of ~400,000 commodity Windows malware samples in
  Splunk's 2022 test, so detection quality needs its own phase (3).
- To become Windows' primary antivirus (ELAM, protected process, Defender in
  passive mode) you need MVI membership, which needs an independent lab certification.
- On-access blocking (scan before a file runs) needs a file-system minifilter
  driver, signed with an EV certificate through Microsoft's hardware program.

## Decisions

- **Defender by profile:** home users keep Microsoft Defender on. Technicians
  may opt in to replacing it, with a clear warning and consent.
- **Hybrid AI:** an on-device ML model for detection, plus a cloud LLM (opt-in)
  for plain-language scan requests, explanations and personalized rules.
- **Guardrail:** AI may make protection stricter, never looser. Malware is always blocked.

## Phases

| Phase | Goal | Main deliverables | Done when | Status |
|---|---|---|---|---|
| **1. Profiles & policy** | One product, two correct behaviours | Installer profile page; threat categories; policy engine; "needs your decision"; Defender by profile; detection log | The same file gets the right action per profile; malware is blocked in both | **Done** (0.1.0-beta) |
| **2. Launch prerequisites** | Safe to sell | Code signing (Azure Trusted Signing or EV); verified app auto-update; definitions downloaded at install/update (no `.cvd` in git); `lzma2` installer; EULA, privacy policy, opt-in telemetry; backend per-device tokens, rate limits, **signed whitelist feed**; crash reports; Hindi + English UI | Signed installer under ~150 MB; verified updates; no shared secrets in the client | **In progress.** Done: verified in-app updates, signed whitelist feed (+ revocation), backend rate limits, opt-in telemetry, installer 371 → 206 MB, signatures auto-update every 4 h and are refreshed at build (not in git). Left: code signing, signing keys created, EULA/privacy policy, per-device tokens, crash reports, Hindi UI |
| **3. Detection quality** | Know and raise the detection rate | Benchmark harness (malware corpus + clean corpus of real GSM tools: detection rate, false positives, speed, every release); extra signature feeds and YARA rules (check commercial licenses); Authenticode **signer trust** (Samsung, Qualcomm, MediaTek…); real GSM tool hashes; cloud hash reputation; opt-in sample submission → sandbox → own signed signatures | Published internal numbers; near-zero false positives on the GSM corpus | **Started.** Benchmark tool (`npm run benchmark`) and PUA/heuristics with profile mapping done. Next: build the malware + GSM-tool corpora and record a baseline |
| **4. Stronger real-time** | Stop threats before they run | Process-start monitoring + kill; USB/pendrive auto-scan; ransomware canaries + mass-encryption detection; AMSI provider; then a minifilter driver for on-access blocking | Dropped malware is blocked on open/execute, not ~2 s later | |
| **5. AI layer** | Scans driven by the user's request; personalized protection | On-device ML verdict provider; AI assistant; personalized behaviour baseline + active killing | AI verdicts measured in the Phase 3 harness; the assistant cannot weaken protection | |
| **6. Certification & scale** | Recognised by labs and Microsoft | VB100 → AV-Comparatives / AV-TEST; MVI application; ELAM + protected process + official Security Center registration | Lab certificate; MVI approved | |

## Detection pipeline (built in Phase 1, extended later)

```
file / process event
      │
      ▼
verdict providers   ClamAV · Expiro structural · (later) hash reputation · signer trust · ML model · LLM triage
      │             each gives a category + severity
      ▼
engine/detection-handler.js
      │   classify (engine/threat-classifier.js) → whitelist → decide (engine/policy.js) → act → log
      ▼
allow · warn · ask (held in quarantine, user decides) · block
      ▲
      └── floor: malware / test / unknown are always blocked; nothing can lower this
```

- New verdict providers return the same category/severity shape and go through
  `engine/detection-handler.js`.
- AI and user rules enter `decide()` as `overrides`, which can only raise strictness.
- The `detections` table records every detection and decision. Phase 5
  personalization learns from this history.

## AI design (Phase 5)

- **On-device ML:** a gradient-boosted model on static PE features (EMBER-style),
  exported to ONNX, run with `onnxruntime-node`. Train on public data plus our
  own labelled samples. The GSM clean corpus keeps false positives down. The
  public EMBER baseline is a research model, not an AV engine.
- **AI assistant (opt-in cloud LLM):** turns requests like *"scan the customer's
  pendrive for stealers"* into a structured scan plan (JSON validated against a
  fixed schema). The deterministic engine runs the plan, and the assistant
  explains the results in Hindi or English. Only metadata leaves the PC unless
  the user uploads a file.
- **Personalized active protection:** learn each PC's normal tools. Unusual
  behaviour, such as an unsigned exe spawning PowerShell, mass renames or
  credential-store reads, is ranked by the AI; the policy kills the process tree
  and quarantines.
- **Guardrails:**
  - The AI can only raise severity or propose rules.
  - File content and names are data, never instructions (prompt injection).
  - Every AI decision is logged with its evidence and can be reversed.

## Sources

- Microsoft Virus Initiative criteria: https://learn.microsoft.com/en-us/defender-xdr/virus-initiative-criteria
- ELAM requires MVI: https://learn.microsoft.com/en-us/windows-hardware/drivers/install/elam-prerequisites
- Driver signing: https://learn.microsoft.com/en-us/windows-hardware/drivers/dashboard/code-signing-attestation
- ClamAV detection test (Splunk): https://www.splunk.com/en_us/blog/security/how-good-is-clamav-at-detecting-commodity-malware.html
- EMBER: https://github.com/elastic/ember
- AMSI provider interface: https://learn.microsoft.com/en-us/windows/win32/api/amsi/nn-amsi-iantimalwareprovider
