---
name: phone-prep
description: Use when interview prep in my-profile/interview-prep/ has changed in a session with the candidate present, when /interview or /profile reaches its last step, or when the candidate asks to update, refresh or open their interview prep on the phone.
allowed-tools: Read, Edit, Bash(node phone/artifact.ts:*), Bash(grep:*), ToolSearch, mcp__claude-artifacts__get_artifact, mcp__claude-artifacts__list_files, mcp__claude-artifacts__publish_files
---

# /phone-prep

Keeps the candidate's private phone page in step with their interview prep. The page is a Claude artifact
that only they can open. Nothing goes online without their yes in this chat. `stated` 2026-12-22

An unattended run never uses this skill. That covers /hunt, /outreach, a scheduled task and any subagent.

## Steps

1. Run `node phone/artifact.ts --status`. If it fails, quote its message, put nothing online and stop.
   `UNCHANGED` ends the skill. If the candidate asked for the update or the page, say it is up to date and give
   the link, which `get_artifact` returns for the slug in step 5.
2. Ask one question in chat, with the counts from step 1, and wait for the answer. For example:
   "Your interview prep changed: 3 questions updated and 1 new. Update your private phone page?"
   Skip the question only when the candidate's latest message asks for this update. Count removed questions too.
3. On a no, or no clear answer, stop. The next run compares again, so nothing is lost.
4. On a yes, run `node phone/artifact.ts`. It drops everything that mentions pay and stops on a pay figure.
   If it stops, quote its message and put nothing online, even if the candidate says to go ahead. Name the file
   it points to, `my-phone/pay-hits-prep.txt`, and never quote the figure or edit the output to get past it. The fix is to the prep itself, with the candidate. Then
   start again from step 1.
5. Read `artifact_slug` under `[phone]` in `my-profile/inputs.toml` with grep, then call `get_artifact` on it.
   - `read` is `owner`: carry on, and note `version`.
   - `read` is anything else: the page is shared, so say who can see it and ask before updating. On a yes, pass that value
     as `shared_live` in step 6, and the page's title as `artifact_title` when it is `public`. On a no, stop.
   - The slug is empty: this is the first time. Leave `slug` and `base_version` out of step 6, use the title
     "Interview drills" and the icon `cards`, and save the new slug under the key.
   - The artifact is gone: say so and ask whether to create a new one. Never pick another by its title.
6. Call `list_files` on the slug, then `publish_files` with that `slug`, `version` as `base_version`, and both files by absolute path:
   `my-phone/artifact/index.html` as `index.html` and `my-phone/artifact/prep.json` as `prep.json`.
   On a version conflict, run step 5 again once. On a second one, stop and say so.
7. Only after it succeeds, run `node phone/artifact.ts --live`.
8. Tell the candidate in one line what was updated, with the link.

## Rules

- Never use `npm run phone:publish` for this. It pushes to a public GitHub repository.
- A yes covers one update. The next change needs a new yes.
- Keep question ids as they are. The ratings saved on the phone are stored by id.
