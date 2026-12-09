# Audit: what assumes the candidate is a software engineer

Read-only audit. No engine file was changed. The goal is to run the engine for a candidate in another
field, such as a chartered accountant (CA) in India, without forking it.

Scope read: `process/instructions.md`, `process/contracts.md`, `process/constants.ts`, `process/runners/*.md`,
`process/tools/*.ts`, `.claude/agents/*.md`, `.claude/skills/*/SKILL.md`, `my-profile.example/`, `src/` and
`server/`. Nothing under `my-profile/`, `my-sessions/` or `my-applications/` was opened. No tests were added.

Status words used below:

- **Setting** means the value already comes from `inputs.toml` or the profile. Nothing to change.
- **Hard-coded** means it sits in engine code, an engine document or the dashboard.
- **Mixed** means a setting exists but a default or a second copy is hard-coded.

## Summary

1. The engine is already good on **geography, pay, caps, lanes and deal-breakers**. Those are settings.
2. It is not neutral on **what a good match is**. The five match parts, the prelim title regexes, the
   keyword-to-regex builder and three dashboard files all name forward-deployed AI work. This is the largest
   cluster (items 1 to 12) and the one that blocks a CA from getting a meaningful score.
3. R1 in `process/instructions.md` holds several rules that are one candidate's facts, not engine rules
   (items 13 to 18). That also breaks the standing rule "the engine names nobody".
4. Four runners are tech-only by content (Hirist, Work at a Startup, the software category of Remotive, and the
   Uplers job-function list). Each is already switchable through `search.live_sources` (items 19 to 24).
5. The resume pipeline assumes LaTeX on Overleaf at exactly two pages (items 25 to 28).
6. Everything else (agents, skills, outreach, FAQ) is mostly neutral. The remaining hits are examples and
   wording (items 29 to 50).

Cheapest first move: items 1, 2, 13 and 25 are the four changes that unlock the most. Section "Suggested order"
at the end says how to split them.

---

## A. Scoring and ranking

### A1. The five match parts are named and weighted for forward-deployed AI work

1. **The part names are the contract.** `fd_30`, `ai_25`, `reach_20`, `level_15`, `stack_10` are column names in
   the ledger, the stage JSON, the board and the matcher prompt. The suffix is the weight, so a weight change is
   a rename.
   - Where: `process/constants.ts:532` (`TRIAGE_COMPONENTS`), `:579-580` (`PROSPECT_COLS`), `:647`
     (`MATCH_WEIGHTS`); `process/contracts.md:54`, `:346-350`, `:755-756`; `process/tools/li-score.ts:18`;
     `process/tools/ingest.ts`, `applications.ts` and `validate.ts` (all import the same list).
   - Status: **hard-coded.**
   - Proposal: keep the five columns and make them roles, not topics. Rename `fd_30` to `core_30` and `ai_25` to
     `domain_25` (or keep the CSV names and map them). Add `[scores.parts]` to `inputs.toml` with one table per
     part: `label`, `max`, `rubric` (one sentence). The engine keeps five slots. Only the label and the rubric
     text change. If the CSV rename is too wide, add a read-only alias map in `constants.ts` and do the rename later.

2. **The rubric text for each part is forward-deployed AI.** "fd: hands-on building of AI systems and ownership
   of the outcome, for a customer", "ai: agents, RAG, evals and orchestration", "stack: overlap with the stack in
   work-portfolio". A CA's rubric would be, for example, core: audit, tax or advisory scope; domain: regulation
   named (GST, IFRS, Ind AS); stack: tools such as Tally, SAP, Power BI.
   - Where: `process/instructions.md:470-471`, `:480-493`; the matcher prompt in `process/tools/li-score.ts:56-61`
     (it repeats the five names and says "projects and numbers from the portfolio").
   - Status: **hard-coded** (prose in the engine's own instructions).
   - Proposal: instructions.md R1 reads the rubric from the profile. Add a `## Scoring rubric` section to
     `my-profile/profile.md` (one paragraph per part, `stated`). R1 then says "score each part against its
     paragraph in `P/profile.md`". `li-score.ts` builds `OUTSPEC` and `PARTS` from `[scores.parts]` instead of the
     literal string.

3. **The match-part labels on the dashboard are hard-coded.** "Forward deployed fit", "AI work", "Customer reach",
   "Seniority", "Stack". Two copies of the maxima exist.
   - Where: `src/components/format.ts:39`; `src/data/board.ts:14`.
   - Status: **hard-coded.**
   - Proposal: read `label` and `max` from the same `[scores.parts]` table through the existing inputs reader,
     or via `engine.ts config`. Drop the second copy of the maxima.

### A2. Prelim (the queue order) reads the title for forward-deployed and AI words

4. **`FD_*` and `AI_*` title regexes.** Forward deploy (40 points), customer, solutions, delivery or
   implementation engineer (16), member of technical staff (10), bare architect (6). AI words: ai, genai, llm,
   agentic, ml, rag, nlp, "machine learning" (30 or 18). For a CA every title scores 0 on both, so prelim reduces to
   reach plus seniority and the queue order stops meaning anything.
   - Where: `process/tools/prelim.ts:51-59`, scoring at `:96-106`; weights at `process/constants.ts:645`;
     the table in `process/instructions.md:470-471`.
   - Status: **hard-coded.**
   - Proposal: `[prelim]` table in `inputs.toml`: `core_strong = []` (phrases worth the full part),
     `core_medium = []`, `core_weak = []`, `domain_strong = []`, `domain_weak = []`, each a list of
     case-insensitive whole-phrase strings, and the weights beside them. The code compiles them with the existing
     `matcher()` helper at `prelim.ts:41`. Seed them from `targets.primary`, `targets.equivalent_titles` and
     `search.primary`, so an empty `[prelim]` falls back to "title contains a target title = strong". That fallback
     is the smallest change.

5. **Seniority words.** `senior|sr|staff|principal|lead|head|distinguished|chief` and `manager|director`. A CA
   ladder is article, semi-qualified, assistant manager, manager, senior manager, associate director, partner.
   - Where: `process/tools/prelim.ts:61-62`, `:111-114`.
   - Status: **hard-coded.**
   - Proposal: `[prelim] senior_words = []` and `manager_words = []` with the current lists as the defaults.

6. **Aggregator and pre-sales penalties.** `jobgether|ladders|dice|monster` and `pre-sales`. The aggregator list
   is board-generic and fine as a default. Pre-sales is a tech-sales idea.
   - Where: `process/tools/prelim.ts:64-65`, `:116-119`; `process/constants.ts:646`.
   - Status: **hard-coded**, low harm.
   - Proposal: `[prelim] aggregators = []` and `penalty_words = []` (default `["pre-sales"]`).

### A3. The matcher's own wording

7. **"Technical" skill language inside the match.** `stack` is "overlap with the stack"; the extract JSON has a
   `stack` list; deal-breaker kinds are `primary skill` and `strict stack`.
   - Where: `process/instructions.md:486`, `:612-613`; `process/contracts.md:728`, `:739`;
     `process/tools/li-score.ts:19`, `:60`, `:169`; `process/constants.ts:240` (`stacks_lacked`).
   - Status: **Mixed.** The lists are settings (`deal_breakers.*`), the vocabulary is tech.
   - Proposal: no schema change. Add one sentence to R1: "stack means the tools, systems or standards the field
     names, for example Tally or Ind AS". Optionally rename the key `stacks_lacked` to `tools_lacked` with a
     one-release alias.

8. **The old per-part floors carry the same names.** `collapse_fd`, `collapse_ai`, `collapse_stack` in `[scores]` are the old per-part
   floors and carry the same names.
   - Where: `my-profile.example/inputs.toml:117-123`; `process/constants.ts:236`, `:445`.
   - Status: **Mixed.** They follow whatever item 1 decides.
   - Proposal: rename together with item 1.

---

## B. Sweep: keywords, titles and the title filter

9. **Keyword to on-phrase regex.** `li-harvest.ts` builds a title regex from each search keyword. It has a
   special case for "forward deployed", a generic-word list (`engineer`, `developer`, `senior`...), and an
   `adjacent` rule that looks for an AI word plus a role noun (`engineer|architect|developer|scientist|...`).
   For "chartered accountant", "statutory audit" or "GST manager" the generic list does not apply and the `adjacent`
   tranche never fires.
   - Where: `process/tools/li-harvest.ts:173-188`; the same rule in prose at `process/runners/linkedin.md:79-81`;
     `process/instructions.md:2011` (example keyword).
   - Status: **hard-coded.**
   - Proposal: `[search] generic_title_words = [...]` (default the current set) and
     `[search] adjacent_terms = []` plus `adjacent_roles = []` (empty means no adjacent tranche). Remove the
     forward-deployed special case and let a keyword that wants a custom pattern list it in
     `[search.on_phrase]` as `"<keyword>" = "<regex>"`. The comment at `li-harvest.ts:173` already names this
     upgrade.

10. **Title-level hard filter for juniors.** `intern|trainee|fresher`. For a CA, "article assistant" and
    "articled clerk" are the junior titles. "Trainee" can also mean a CA trainee in a firm.
    - Where: `process/tools/li-harvest.ts:190`, `:459`; `process/instructions.md:565-570`.
    - Status: **hard-coded** words, years are already a setting (`scores.junior_max_years`).
    - Proposal: `[search] junior_title_words = ["intern", "trainee", "fresher"]`.

11. **Company-name noise.** `technologies|technology|tech|labs|software|solutions|systems|ai` are stripped in
    dedupe so "Acme Technologies" equals "Acme". Harmless for a CA but "associates", "and co", "llp", "chartered
    accountants" are the noise in an Indian practice name.
    - Where: `process/tools/dedupe.ts:26-28`; the `fde` alias at `:67`.
    - Status: **hard-coded.**
    - Proposal: `[search] company_noise_words = []` appended to the built-in list. Move the `fde` alias into the
      same file as a `[search] title_aliases = {}` table.

12. **Remote boards search terms.** Himalayas and Remotive are filtered by hand-written query. The Remotive URL
    pins the software category.
    - Where: `my-profile.example/inputs.toml:229`; `process/tools/boards.ts:242-265`.
    - Status: **Setting**, with a tech default. The URL is a setting; the example value is
      `category=software-development`.
    - Proposal: change the example to `category=<set me>` and note the Remotive category names in the comment. No
      code change. The terms already come from `boards.terms`.

---

## C. Hard filters and rules in R1 that are one candidate's facts

These are not tech assumptions as such. They are one person's stated facts living in `process/`, which the
standing rule "the engine names nobody" forbids. A CA would meet them as wrong behaviour.

13. **"The role is not an engineering role, or it is in the wrong discipline."** Also the "wrong discipline" pin in
    the dashboard. For a CA the discipline test is the opposite.
    - Where: `process/instructions.md:563`, `:643`; `src/data/drops.ts:34` (regex `not engineer`);
      `process/runners/linkedin.md:450` (sales engineer note).
    - Status: **hard-coded.**
    - Proposal: `[targets] discipline = ""` (one phrase, for example "engineering" or "audit, tax and finance").
      R1 reads "the role is outside `targets.discipline`". Change `drops.ts` to match `wrong discipline|not .* role`.

14. **Four candidate-specific hard filters.** The JD turns on SOC 2, ISO 27001 or threat modelling; requires
    fine-tuning, open-source LLMs or small language models; gig work that trains a model; hiring drives or walk-in
    drives; a move outside India.
    - Where: `process/instructions.md:578-581`, `:608`; `process/runners/naukri-search.md` (walk-in quirk).
    - Status: **hard-coded.**
    - Proposal: `[hard_filters] avoid_in_jd = []` (phrases that drop a role with a quoted line),
      `[hard_filters] reject_gig_work = true`, `[hard_filters] reject_drives = true`, `[hard_filters]
      reject_relocation = true`. The matcher already quotes a JD line for a deal-breaker, so `avoid_in_jd` can
      reuse the `deal_breakers.primary_skills` path with the kind `jd phrase`. Move today's wording into the example
      profile as comments.

15. **"The JD makes another language a hard requirement."** Reasonable for India (Hindi, Kannada) but it is a
    candidate fact.
    - Where: `process/instructions.md:571`, `:645`.
    - Status: **hard-coded.**
    - Proposal: `[hard_filters] languages_ok = ["english"]`. A JD that requires another language drops. An empty list
      turns the filter off.

16. **"Contract and freelance work is wanted as much as full-time."** A CA may well want the opposite (articleship,
    retainers, or a full-time post only).
    - Where: `process/instructions.md:577`, `:541`, `:645`; `process/runners/remote-boards.md:6`;
      `my-profile.example/inputs.toml:53-55`.
    - Status: **Mixed.** Floors are settings (`pay.contract_floor_usd_hour`); the preference is prose.
    - Proposal: `[targets] employment` already exists. Make R1 use it: a type outside `targets.employment` is a
      `HELD:` reason, not a hard filter. Add `targets.accept_contract = true`.

17. **Part-time is a hard drop.** Fine for most, but a CA practice often offers part-time or retainer work.
    - Where: `process/instructions.md:577`; `process/tools/boards.ts:277` (`part_time` drop).
    - Status: **hard-coded.**
    - Proposal: `[hard_filters] reject_part_time = true`.

18. **Naukri invites are always answered and some are "plainly wrong".** The rules are generic. The one tech
    word is "not an engineering role", already item 13.
    - Where: `process/instructions.md:641-649`.
    - Status: **Setting** once item 13 is done.

---

## D. Lanes and runners

19. **Hirist is a tech board.** The runner's first line says so. The URL has `industry=` blank and the cards show
    "skill tags". A CA would not search it. The lane is already off unless listed.
    - Where: `process/runners/hirist.md:7`, `:23`; `process/tools/hirist.ts` (parked).
    - Status: **Setting.** `search.live_sources` switches it. Hard-coded: the CLAUDE.md lane list and `/setup` step
      5c both always walk the candidate through Hirist sign-in.
    - Proposal: `/setup` asks which lanes the candidate wants, then signs in only to those. See item 41.

20. **Work at a Startup is YC and tech.** Founders, algolia index, "always add the bare lanes `AI engineer` and
    `deployment engineer`", "skip Member of Technical Staff".
    - Where: `process/runners/workatastartup.md:5-9`, `:36-38`; `process/constants.ts:479-483` (`waas` source,
      `waas_message` channel); `.claude/agents/resume-tailor.md` (founder message); `budgets.waas_messages` and
      `scores.waas_send_match_min`, `reach.waas_foreign_remote_cap`, `pay.waas_ask_usd_year` in `inputs.toml`.
    - Status: **Setting** for the switch (dormant by default). Hard-coded: the two always-added lane phrases.
    - Proposal: `[search] waas_extra_lanes = []`. Leave the lane dormant. Move the four `waas_*` keys into a
      `[waas]` table so a non-tech `inputs.toml` can omit the table.

21. **Uplers job-function list.** 54 options, tech-heavy: Backend Development, ML Engineer, AI Engineer and so on.
    - Where: `process/runners/uplers.md:26`, `:84`.
    - Status: **Setting** (lane switch). Hard-coded: nothing the engine depends on, since it is a quirk note.
    - Proposal: none beyond keeping the lane off. Add a one-line "tech-leaning" tag to the runner header so
      `/setup` can show it.

22. **Remote boards are four tech-first feeds.** Remote OK, Himalayas and We Work Remotely list mainly tech and
    design roles. Remotive is category-filtered. The runner also assumes the candidate takes remote work paid in any
    currency.
    - Where: `process/runners/remote-boards.md:6`, `:22-33`; `my-profile.example/inputs.toml:223-238`.
    - Status: **Setting** (lane switch, `boards.feeds`, `boards.terms`).
    - Proposal: none to the code. The runner's "What it is" says the candidate "takes fully remote work for an
      employer in any country". Make that read from `[targets] employment` and `reach.anywhere_tokens` rather than
      prose. For most non-tech candidates the lane is simply off.

23. **LinkedIn runner known quirks are keyword-specific.** AI Architect tier, Sales Engineer, Solutions
    Engineer, Customer Engineer, Member of Technical Staff. These are findings from one search list.
    - Where: `process/runners/linkedin.md:448-453`, `:467`, `:508-517` (a list of prelim gaps, all forward-deployed).
    - Status: **hard-coded** prose in the engine's runner.
    - Proposal: move these into the profile's own Known quirks, or into `my-profile/` notes. The engine runner keeps
      only site mechanics. This matches the "engine names nobody" rule.

24. **LinkedIn job-preferences titles.** The closed taxonomy list names AI and solutions titles.
    - Where: `process/runners/linkedin.md:494`.
    - Status: **hard-coded** wording only.
    - Proposal: read the nearest titles from `targets.primary`.

---

## E. Resume and profile surfaces

25. **Resume is LaTeX on Overleaf at exactly two pages.** The variant `.md` becomes `.tex`, is uploaded to Overleaf,
    compiled on pdfLaTeX, must be "exactly 2 pages with 0 errors", with fixed `\vspace` 4pt and margins 0.45in and
    0.4in. A CA resume is commonly one page, a Word file or an ICAI-style layout, and often has no LaTeX.
    - Where: `.claude/skills/profile/SKILL.md:251-265`; `process/instructions.md:1754-1775` (R11);
      `my-profile.example/resume/README.md:17-23`; `my-profile.example/profile.md:77-81`, `:96-99`; `/setup` step 6
      (`.claude/skills/setup/SKILL.md:155-160`); `validate` warnings `STALE RESUME`.
    - Status: **hard-coded.** `inputs.toml` has no `[resume]` table.
    - Proposal: add `[resume] builder = "overleaf"` (or `"file"`), `pages_max = 2`, `pages_exact = true`,
      `source_format = "tex"` (or `"docx"`, `"pdf"`). With `builder = "file"` the candidate keeps the PDF in
      `resume/<variant>/` and `/profile` skips R11's upload and compile. `/setup` area 6 runs only for `overleaf`.
      The `\vspace` and margin figures move to a `[resume.tex]` table or a comment in the variant brief.

26. **The "no ATS-rewrite" rule and the variants table are generic.** The matcher picks a fixed variant. This
    works for a CA with one or two variants. No change.
    - Where: `process/instructions.md:722-737`.
    - Status: **Setting.**

27. **GitHub appears as a default identity field.** The example profile's Identity line lists GitHub. The
    Lever field list names `urls[GitHub / Other]`.
    - Where: `my-profile.example/profile.md:11`; `process/runners/external-ats.md:136`.
    - Status: **Setting** (the profile). Hard-coded: only the example text.
    - Proposal: change the example to `Links: <LinkedIn, and any other profile>`. No engine code reads GitHub.

28. **Profile sync surfaces.** The example `## Accounts` and `## Sync surfaces` list Work at a Startup and
    Simplify. Naukri's `## Resume` paragraph guidance says "one technical paragraph naming the specific tools".
    - Where: `my-profile.example/profile.md:101-119`; `.claude/skills/profile/SKILL.md:285-290`;
      `process/runners/simplify.md` (Simplify is a tech-job autofill site, an `ours` reading).
    - Status: **Mixed.**
    - Proposal: example lists only LinkedIn, Naukri and Gmail, and says "add the sites you use". Change "technical
      paragraph" to "one paragraph that names the specific tools, standards and figures".

---

## F. Screening answers, portfolio and writing rules

29. **Easy Apply answer prompt.** It reads `work-portfolio.md` and the FAQ and answers from them. The sample in the
    script's self-test is "How many years of work experience do you have with Python?" for "AI Engineer".
    - Where: `process/tools/ea-apply.ts:106-126`, `:758-763`.
    - Status: **Setting** (the prompt is generic). The self-test is tech only.
    - Proposal: change the self-test sample to a neutral question. No behaviour change.

30. **Work portfolio is a project record.** The template has a `Stack` row ("languages, services, tools") and
    "Read from: repository, URL or file".
    - Where: `my-profile.example/work-portfolio.md:5-21`.
    - Status: **Setting.** It is a template.
    - Proposal: rename `Stack` to `Tools and standards` and `Read from` to `Source (repository, ledger, filing, URL
      or file)`. A CA's evidence is engagements, filings and client counts, which the table already fits.

31. **Years rule.** "Count from the earliest project that clearly uses the skill." Generic.
    - Where: `my-profile.example/faq.md:20-28`.
    - Status: **Setting.**

32. **The register in R5.** British spelling, no contractions, banned verbs. These are generic and fine for India.
    - Where: `process/instructions.md:771-801`.
    - Status: **Mixed.** The spelling choice is a candidate preference.
    - Proposal: `[writing] spelling = "british"` is optional. Low priority.

33. **Reply rules rule 1 and 2.** "Leave out the stack and the pipeline steps", "use a technical term only where it is
    true of the candidate's work".
    - Where: `my-profile.example/reply-rules.md:15-18`.
    - Status: **Setting** (a starter file that `/profile` replaces).
    - Proposal: reword rule 1 to "Leave out tools and process steps unless the sender asked".

34. **Interview prep uses a technical question set.** R13 writes Prep tabs for "technical, cloud and FDE-practice"
    questions with coding and tactics blocks.
    - Where: `process/instructions.md:1798-1845`; `src/data/prepTypes.ts:76`, `:181-190`;
      `.claude/skills/interview/SKILL.md:118-121` (`format` such as "live coding pair or system design whiteboard").
    - Status: **Mixed.** The tab list comes from `meta.json`, so the plan is data. The type names are tech.
    - Proposal: the `meta.json` plan already allows other tabs. Add a note to R13: "tabs follow the field". Rename the
      `tech` id prefix only if it blocks. No schema change.

---

## G. Outreach (LinkedIn)

35. **Post search terms.** `prospect.post_terms` is a list of "role term plus hiring". It is a setting. The example
    in R14 and the runner say "forward deployed engineer hiring" and hashtags `#ForwardDeployedEngineer`, `#AIAgents`.
    - Where: `process/instructions.md:2011`; `process/runners/linkedin.md:260`, `:467`; `[prospect] hiring_tags`,
      `role_tags` in `inputs.toml`.
    - Status: **Setting.** Examples are tech only.
    - Proposal: replace the examples in prose with `<role> hiring`. No code change.

36. **Who to message at a role.** Hiring manager, the job's poster, then a recruiter (`recruiter`, `talent
    acquisition`, `talent partner`). In a CA firm the right person is often a partner or a senior manager, and
    in a company a Finance Controller, CFO, or HR head.
    - Where: `process/instructions.md:2188-2215`; `.claude/agents/post-reader.md` (not checked line by line; it is dispatched with this order).
    - Status: **hard-coded** order and words.
    - Proposal: `[prospect] contact_order = ["hiring manager", "poster", "recruiter"]` and `[prospect]
      recruiter_titles = ["recruiter", "talent acquisition", "talent partner"]`. For a CA add "partner", "finance
      head", "CFO". The code only has to read two lists.

37. **Post judging rule 4.** "A post that asks for a year of experience or less is a junior role." Fine, but the
    one-year number is hard-coded.
    - Where: `process/instructions.md:2168-2185`.
    - Status: **hard-coded.**
    - Proposal: reuse `scores.junior_max_years`.

38. **Post judging rule 7.** "Comment for referral is not its only way in." Generic.

---

## H. Agents and skills

39. **Agents are neutral.** `matcher`, `applier`, `inbox-reader`, `messenger`, `post-reader`, `retro-editor`,
    `sweep-source`, `resume-tailor` name the portfolio, never a stack. The only tie to the field is item 20
    (`resume-tailor` and `workatastartup.md`).
    - Status: **Setting.** No change.

40. **`/hunt` and the hunt skill list Hirist and Uplers by flag.** `--hirist`, `--uplers`, `--remote-boards` are
    always accepted.
    - Where: `.claude/skills/hunt/SKILL.md:4`, `:33-38`, `:64`; `CLAUDE.md` (lane list).
    - Status: **Mixed.** Whether a non-live lane's flag is refused was not checked.
    - Proposal: none. Only a doc note that the flags are for live lanes.

41. **`/setup` signs in to Hirist and Overleaf for everyone.** Areas 5c and 6.
    - Where: `.claude/skills/setup/SKILL.md:41`, `:137-143`, `:155-160`.
    - Status: **hard-coded** flow.
    - Proposal: ask "which lanes do you want" first (a multi-select from the runner list), write
      `search.live_sources`, then run only the sign-in areas for those lanes. Skip Overleaf when
      `resume.builder = "file"` (item 25).

42. **`/profile` build mode.** Step order and the Overleaf mechanics (item 25), the LinkedIn and Naukri paragraph
    advice (item 28), and a build of interview prep that links to Learn chapters.
    - Where: `.claude/skills/profile/SKILL.md:68-71`, `:125-131`, `:176-180`.
    - Status: **Mixed.** The Learn link step assumes Learn content applies.
    - Proposal: make the Learn link step conditional on `[learn] enabled = true`.

---

## I. Dashboard and server

43. **Learn tab and its grader are forward-deployed AI.** Courses are tech by design and are noted only briefly.
    The grader prompt is hard-coded to "a senior interviewer hiring forward-deployed AI engineers... retrieval
    and LLM systems". The Prep judge prompt is generic ("a senior interviewer").
    - Where: `server/learn/grade.ts:30`; `src/learn/content/` (courses); `src/App.tsx:29`, `:299-300`;
      `src/components/Rail.tsx:45`; Today's "Learn reviews due" in `src/components/Today.tsx`; phone build.
    - Status: **hard-coded.**
    - Proposal: (a) read the interviewer description from `[learn] interviewer = "..."` (one sentence) with the
      current text as the default; (b) add `[dashboard] areas = [...]` so the Rail hides Learn, and Today hides the
      Learn row, when the area is off. The rail and the `TabKey` list are already one array at `Rail.tsx:16`.

44. **Projects tab uses Learn's reader and `my-projects/`.** It reads a candidate's own past work as chapters, so
    it fits any field. It is built from the Learn engine, so item 43(b) must hide the two together or separately.
    - Where: `src/data/projects.ts`; `src/components/Projects.tsx`; `src/components/Rail.tsx:44`.
    - Status: **Setting** (private data, no tech content).

45. **Drop-reason pins.** `Skills mismatch` (stack or primary skill), `Work not wanted` (the strings `classical
    ML`, `conversational`, `pre-sales`).
    - Where: `src/data/drops.ts:43-47`.
    - Status: **hard-coded** (the last three terms are one person's).
    - Proposal: drop the three named terms and match on `work_not_wanted|not building` only.

46. **Source and lane labels.** `Work at a Startup`, `Hirist`, `Uplers`, `Remote boards`, `wellfound`,
    `simplify`.
    - Where: `src/components/format.ts:29-31`, `:49`; `src/components/Campaigns.tsx:157`;
      `src/data/campaigns.ts:14-30`; `server/lanes.ts:6`.
    - Status: **hard-coded** lists, but a lane that never runs shows no rows. Campaigns lists all eight regardless.
    - Proposal: have Campaigns filter its eight cards by `search.live_sources` and `prospect.live_lanes`. One filter
      in `campaigns.ts`.

47. **Phone copy.** Builds Learn and Prep into a public GitHub Pages repo. The pay scan is field-neutral.
    - Where: `phone/`, `CLAUDE.md` (phone section).
    - Status: **Setting** (`[phone] github_login`). Learn content is tech (item 43).

---

## J. Locale assumptions (brief)

A CA in India keeps India as the home market, so these stay valid. A candidate in another country needs them.

48. **Pay figures are INR and USD.** `pay.*_inr_lakh`, `pay.*_usd_*`, `engine.ts pay below invite`, and the
    LinkedIn money rule "an INR band never fires this rule".
    - Where: `my-profile.example/inputs.toml:51-67`; `process/runners/linkedin.md:179-187`;
      `process/tools/pay.ts`.
    - Status: **hard-coded** currencies.
    - Proposal: later work. A `[pay] currency` key and generic `*_floor`/`*_expected` names. Not needed for a CA in India.
      The USD hourly and abroad keys can stay at 0 (off).

49. **IST run times.** `outreach.linkedin_run_times` are HH:MM in IST.
    - Where: `my-profile.example/inputs.toml:208`; `process/tools/li-score.ts` (`ist()`).
    - Status: **hard-coded** zone. Fine for India.

50. **India-specific lanes.** Naukri, Hirist, Uplers. All already switchable.

---

## K. Already settings (no change needed)

Targets (`targets.*`), search phrases (`search.primary`, `search.rotation`), lanes (`search.live_sources`),
blocked companies, reach tokens, junior years (`scores.junior_max_years`), deal-breakers (`deal_breakers.*`),
pay floors, LinkedIn and outreach caps, budgets, concurrency, hiring tags (`prospect.hiring_tags`, `role_tags`,
`place_tags`), post terms, remote-board feeds and terms, mail audit queries, Prospects dormancy, the resume variant
table and the answer bank.

---

## Suggested order (smallest change, biggest unlock)

1. **Item 13 and 14 (one PR).** Add `[targets] discipline` and `[hard_filters]`. Move the person-specific R1 lines
   into the example profile as comments. No schema break.
2. **Items 2, 3, 7 and 1 (one PR).** Add `[scores.parts]` and a `## Scoring rubric` profile section. Keep the CSV
   column names for now. Update `li-score.ts` and the two dashboard files to read it.
3. **Items 4 to 6 and 9 to 11 (one PR).** `[prelim]` and `[search]` word lists, with the current text as defaults.
   After this a CA candidate scores and sweeps on their own title words.
4. **Item 25 (one PR).** `[resume] builder`, `pages_max`, `source_format`. Gate `/setup` area 6 and R11 on it.
5. **Items 41, 43 and 46 (one PR).** `/setup` lane picker, `[dashboard] areas`, `[learn] interviewer`, Campaigns
   filtered by live lanes.
6. **Doc-only pass.** Items 12, 23, 27, 28, 29, 30, 33, 35, 45: examples and wording only.

## What this audit did not cover

- `my-profile/`, `my-sessions/`, `my-applications/`, `my-learn/` and `my-projects/` (not opened, as asked).
- The Learn course content under `src/learn/content/` beyond its folder names (tech by design).
- `process/lib/*` helpers, `phone/` scripts and `vite.config.ts` beyond a grep for field-specific words.
- Whether the LinkedIn, Naukri or Gmail site mechanics suit a CA. They are field-neutral in the files read.
- Line numbers are from the checkout of branch `funny-raman-6ded35` on 2026-12-09.
