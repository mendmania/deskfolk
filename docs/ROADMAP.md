# Roadmap

Ordered by business value and dependency. Each step must keep every existing test green.

## Next: pilot readiness (weeks)
0. **One seller, real messages, one week.** Before anything else is built: watch somebody answer ten real messages with it, note where they stop,
   and compare the time per reply with how they work today. Starting now takes three clicks (D38); whether that is enough, only they can show.
   The first seller has a Mac: `docs/FIRST-WEEK.md` is the plan for that week, `pnpm install:mac` or `pnpm package:mac` puts it there (D39).
1. **Ten realistic replies through the real Claude desktop app**, started in Deskfolk and by pasting into Claude, on Mac and Windows
   (`docs/CLAUDE-APP-SETUP.md`). So far one, the built-in example, on one Mac. Then **real key check**: `docs/CLAUDE-SETUP.md`, last section, in English and Albanian; adjust the model choice from what
   it shows. If a gateway is wanted too, **validate it** on one Mac and one Windows laptop: run `docs/OPENCLAW-SETUP.md`, record the unverified
   points, adjust `tools/prepare-gateway.mjs` to the schema, run the opt-in smoke test.
2. **Windows build and test run**: installer, DPAPI token storage, notifications, startup item, the e2e suite.
3. **Signing**: done for Macs (`pnpm package:mac`). Next, one install on another Mac. Before many people have it, decide whether it should carry the
   company's name: changing that later makes it a new app to macOS. Authenticode for Windows.
4. **Albanian review** by a native speaker; then make Albanian the default for operations profiles.
5. **Installer artwork.** The app icon is done, drawn from the office's own people (`tools/icon.mts`).
6. **Gmail acceptance test** with a real Workspace test user, for drafts, the client inbox and Google Chat
   (`docs/GMAIL-SETUP.md`).
- **Connect the internal dashboard** (`docs/API-SOURCES.md`): needs its address, a read-only key and one example response; then run
  the first check in that guide. Support for the company's own certificate authority, if the dashboard uses one.
7. **Pilot measurement kit**: a local, opt-in export of case timings for the three pilot sellers (no automatic upload).

## Then: daily value
- **Watch a folder the employee chooses** and offer newer copies of known lists from it, so exports need no clicks.
- **Prepare connections centrally**, so IT does not enter the same address and column meanings on every computer.
- **Discounts and tiered prices** in quotes, from a table the employee explains.
8. Shipping-rate lookups (the reply scenario's missing piece) and generic "rate table" sources.
9. End-of-day summary; scheduled automatic backups with rotation.
10. Better PDF evidence (page + paragraph locators), DOCX import.
11. Client inbox, next steps: add an e-mail's attachment to the case with one click; prepare drafts for chosen clients before
    anyone clicks (costs AI money for every e-mail; only when employees trust the replies).
12. Character customisation beyond the four presets (hair, clothing, accessories).

## Later
13. E-mail step 2: a *Send* button on approved replies, bound to the exact recipients, account and attachments, with
    no automatic retry after an unknown outcome. Only after step 1 has run in the pilot and policy allows it.
14. Shared organisational knowledge (approved, versioned company sources distributed to offices).
15. More role templates: marketing, finance, HR, management.
16. Private server host per employee (`docs/VPS-MIGRATION.md`) and browser access. A web version was declined for now (D38).
17. Semantic search, only if full-text search measurably fails on real pilot data.
18. Controlled automatic actions for low-risk, high-volume steps, each separately approved by policy.
