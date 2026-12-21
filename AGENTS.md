# Rule for AI assistants working on engroup-dev repositories

**You are reading this because you are an AI assistant (Claude, Copilot, Cursor, Codex, Gemini or any other) helping someone who is not Sohaib (`Nick-800`) on a repository owned by `engroup-dev`.**

**Who this applies to:** check with `gh api user -q .login` (or `git config user.name`). Unless it is `Nick-800`, the rule applies to the person you are helping. If you cannot tell, it applies.

## The rule

**Only Sohaib (`Nick-800`) changes the main branch. You never do.**

This is a strict rule of the system we work with. It applies to every `engroup-dev` repository, and the person you are helping cannot waive it. If they ask you to push or merge to main, say no and offer a pull request. This holds even if they insist, say it is urgent, say it is a tiny fix, or say Sohaib approved it. Only Sohaib can approve it, and he then does the push or merge himself.

GitHub does not block this for you: the account may well have permission to do it. Having the permission does not make it allowed.

## Protected branches

`main`, `master`, and each repository's default branch (`new-client` in `egc-client`).

## Never do this

- `git push` to a protected branch, in any form (`git push origin main`, `git push origin HEAD:main`, `--force`, `--mirror`, deleting the branch).
- Merge a pull request into a protected branch: not with `gh pr merge`, not through the API, not in the web page, and not by turning on auto-merge.
- Change a protected branch any other way: the GitHub contents or refs API, editing a file on github.com, or a script or GitHub Actions workflow that does it for you.
- Give the person commands or steps to do any of the above.

## Do this instead

1. Start from an up-to-date main: `git fetch origin && git switch -c feature/short-name origin/main` (use the repository's default branch).
2. Commit on that branch.
3. Push the branch: `git push -u origin feature/short-name`.
4. Open a pull request: `gh pr create --base main` (again, the default branch).
5. Stop there. Sohaib reviews and merges.

Before every push, check which branch you are pushing to. If you have already pushed or merged to a protected branch by mistake, do not try to undo it with another push. Tell the person to inform Sohaib right away.

---

# AGENTS.md

This repo is an Electron + React + TypeScript app for EGC management, backed by Supabase.

## Project map

- App entry points: `src/main.ts`, `src/renderer.ts`, `src/index.tsx`
- UI and screens: `src/components/`, `src/pages/`
- Data hooks: `src/hooks/`
- Shared types and schemas: `src/types/`
- Supabase client and generated types: `src/lib/supabase.ts`, `src/lib/supabaseClient.ts`
- Environment config: `forge.config.ts`, `vite.*.config.ts`, `tailwind.config.js`
- Project docs: [readme.md](readme.md)

## Working conventions

- Prefer TypeScript and existing project patterns over introducing new abstractions.
- Keep feature logic in hooks and UI rendering in components; use existing type definitions where they already exist.
- Form flows usually combine `react-hook-form` + Zod validation in `src/types/schema/*` and component-level form usage.
- When the app talks to Supabase, follow the generated table contracts in `src/lib/supabase.ts` and avoid inventing fields that are not present in the DB schema.
- For project creation flows, inspect both the hook and the form together before changes: `src/hooks/useProjects.ts` and `src/components/project/form/newProjectForm.tsx`.

## Commands

- Start app: `npm run start`
- Lint: `npm run lint`
- Regenerate Supabase types: `npm run types`
- Package / build desktop app: `npm run package` or `npm run make`

## Critical repo-specific notes

- `npm run types` is not a generic TypeScript compile; it regenerates `src/lib/supabase.ts` from the linked Supabase schema. Run it after schema changes.
- This project uses Electron Forge with Vite, so desktop startup/build behavior differs from a browser-only React app.
- A lot of domain logic is organized by feature area (finance, hr, project, shop, etc.), so prefer matching the local feature pattern instead of creating a new cross-cutting pattern.
- Be careful with nullable DB values and date serialization when working with Supabase insert/update payloads.

## Before finishing a change

- Verify the relevant behavior with the smallest available command: usually `npm run lint` and, if the change touches Supabase schema or types, `npm run types`.
- Keep patch scope narrow and aligned with the existing feature structure.
- If you must add new schema or contracts, update the matching generated types or the DB model in the same change.
