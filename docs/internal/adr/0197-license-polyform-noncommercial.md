# 0197. License: PolyForm Noncommercial 1.0.0 with commercial licenses, contributions under a CLA

- Status: Accepted
- Date: 2026-12-11
- Milestone: M15 (applies to every milestone; supersedes ADR 0043)

## Context

On 2026-12-11 the owner decided that VibeGlobe stays free for anyone who does not make money with it, while companies,
and anyone else who earns from it, pay for a license the owner grants. The owner also asked for this to apply to the
versions already published. `PLAN.md` already describes this arrangement (PolyForm Noncommercial 1.0.0, commercial
licenses from the owner, a CLA), which ADR 0015 had adopted and ADR 0043 replaced with MPL-2.0 on 2026-10-24.

Facts checked on 2026-12-11: every commit of the repository is the owner's, so the owner alone holds the copyright and
may license new versions under any terms. `vibeglobe` 0.2.0 and 0.3.0-rc.1 to 0.3.0-rc.5 are on npm under MPL-2.0, and
the repository has been public since 2026-10-21.

## Options considered

1. **PolyForm Noncommercial 1.0.0 and commercial licenses** (chosen): a standard, lawyer-written text with an SPDX
   identifier; noncommercial use, and use by charities, schools, public research and government institutions, is free;
   everything else needs the owner's license. Not open source in the OSI sense: the project is source-available.
2. **AGPL-3.0 and commercial licenses:** open source, but a company willing to publish its own code under the AGPL
   would use VibeGlobe for free, which is not what the owner asked.
3. **Business Source License 1.1:** commercial use paid, each version turning open source after a few years; the owner
   did not ask for the later opening.

## Decision

Option 1.

- `LICENSE.md` in the root and in every package is the PolyForm Noncommercial 1.0.0 text from the PolyForm Project
  (tag `1.0.0` of `polyformproject/polyform-licenses`), after the line
  `Required Notice: Copyright Simone Recchia (https://github.com/SimoneRecchia/VibeGlobe)`, which the license requires
  every copy to carry. Every `package.json` declares `PolyForm-Noncommercial-1.0.0`; `npm run check` and the release
  tarball check require it (`PROJECT_LICENSE` in `scripts/checks/structure.ts`, the one place the identifier is
  written).
- Every source file that carried the MPL Exhibit A notice opens with a two-line notice instead, the SPDX identifier,
  the copyright and the link to `COMMERCIAL.md`, so a file copied out of the repository still says it is not free for
  commercial use; `npm run check` requires it in the distributed sources under `packages/*/src`. The land-mask scripts
  write it into the files they generate.
- `COMMERCIAL.md` says which uses the owner reads as commercial (anything by or for a for-profit organization, inside a
  product or paid service, client work, resale), which are free, and how to ask: recchia.sim@gmail.com with the
  company, the use and its size. The README, the integration guide, `llms.txt` and `CLAUDE.md` describe the license.
  A commercial-license issue template points to the email for quotes.
- `DCO.md` is removed. A DCO sign-off does not let the owner relicense a contribution commercially, so external
  contributors accept `CLA.md` (copyright and patent licenses to the owner and the owner's licensees, under PolyForm
  Noncommercial, commercial or other terms), with a line in their first pull request; the pull request template asks
  for it.
- The test fixture's provider profile in `packages/tools` becomes `CC0-1.0`: fixture data is the owner's, and its
  profile must keep allowing commercial use and packaging, which the pipeline tests rely on.
- **Dependency compatibility.** The license audit keeps its allowlist (MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0,
  ISC, and OFL-1.1 for fonts). Each allows distribution inside a project under any license, noncommercial included, as
  long as its own notices travel with it, which `THIRD_PARTY_NOTICES.md` does (as ADR 0015 recorded the first time).
- **The published versions.** MPL-2.0 has no clause that lets a licensor withdraw it: whoever obtained 0.2.0 to
  0.3.0-rc.5, or a commit before this decision, keeps the MPL-2.0 rights on that copy, commercial use included. What
  can be done is done: those versions are no longer maintained and are deprecated on npm with a message pointing to
  the new license (F722, the owner's step), and every later version and fix exists only under the new terms.
  `COMMERCIAL.md` and the README say so.

## Consequences

- F566, F567, F569, F571, F706 and F707 are `superseded`; F716–F721 carry the same requirements under the new terms,
  and F722 deprecates the MPL-2.0 versions (`docs/internal/feature-changes.md`).
- Open question 40: a lawyer checks `CLA.md` and `COMMERCIAL.md` and writes the commercial license agreement; until
  then licenses are agreed case by case.
- Verified by `npm run check` (license field and notices, with its unit tests), the release tarball tests and
  `npm run licenses` (the audit).
