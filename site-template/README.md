# site-template

The internal site template for Nefantaris. nefantaris-core instantiates this project
for every user site build, and `nef eject` emits it as a standalone React
project. See [../BRIEF.md](../BRIEF.md) for the core's mission.

Built with React, TypeScript, Vite, Wouter, and Tailwind CSS. The build fills
in `src/theme/` (from the resolved theme) and `src/generated/content.ts` (from
the parsed content repo); the checked-in copies of both are minimal
placeholders that keep the template a valid standalone app.

- `src/nefantaris/` — contract types, the markdown-tree renderer, head handling
- `src/entry-server.tsx` — prerender entry (`render(path)` and `sitemapXml`)
- `src/main.tsx` — hydrates prerendered HTML, falls back to client render
- `editor/` — the editor bridge; only `nef dev --editor` copies it into a
  generated project, so builds and ejects never carry it
- `plugin-functions/` — `bundle.mjs` bundles plugin Pages Functions for
  `nef build` and `nef eject`, and `serve.mjs` is the Vite middleware that runs
  them under `nef dev`; an ejected project does not carry it

## Commands

| Command                | Description                      |
| ---------------------- | -------------------------------- |
| `npm run dev`          | Start the Vite dev server        |
| `npm run build`        | Type-check and build to `dist/`  |
| `npm run preview`      | Preview the production build     |
| `npm run lint`         | Lint and auto-fix with oxlint    |
| `npm run lint:check`   | Lint without fixing              |
| `npm run format`       | Format with Prettier             |
| `npm run format:check` | Check formatting without writing |
