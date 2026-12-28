# Inishmore OS interface guide

Design for a crew member moving between jobs, registers and plans. Keep navigation predictable, make the current record easy to identify and give the work most of the screen. Use the [Apple Human Interface Guidelines for macOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos) as a reference for hierarchy, sidebars, toolbars and feedback. Inishmore OS runs in a browser on the ship's network. Keep browser shortcuts, Windows keyboard conventions and native form behaviour.

[Overview](images/overview.png) · [Ship plans](images/ship-plans.png) · [Inventory on a phone](images/inventory-phone.png)

![Overview with navigation, original vessel photograph and tool shortcuts](images/overview.png)

## Start with the shared layout

1. Use [Inventory](../app/web/data/inventory.html) as a starting point for a register. Copy the header including the skip link, brand and ship name. Keep one `main#app-main` with `tabindex="-1"` and one descriptive h1.
2. Load the tool stylesheet first, then [shell.css](../app/web/data/shell.css) and deferred [shell.js](../app/web/data/shell.js). Link the local `mark.svg` icon. Bundle fonts, icons and illustrations locally or use system resources. A disconnected ship must still be able to load the interface from the host.
3. Register a new destination in the `tools` list and `paths` icon map in shell.js. Match its key, URL, label and order in [the overview](../app/web/Inishmore-OS.html), including the Show tools options. Use a short description of what the crew can do there. Keep existing preference keys stable.
4. Put the title and optional one-line context on the left. Put the main action on the right. Use sentence case and verb labels such as **New entry**, **Add item** or **Save changes**. Give one action per task the strongest emphasis. Place filters next to the data they affect.
5. Use a single white surface for related tools, filters and results. Avoid nesting cards. Use the supplied `app/web/data/isle-of-inishmore.png` on Overview and in the Windows tray. Align the photograph to the bottom so the ship remains visible. Reserve the multicolour icons for Overview. Keep working screens quiet.

## Visual defaults

The `--os-*` properties in shell.css are the source of truth. Use them in new tool styles. Change shared values there so other tools stay consistent.

| Role | Token or convention | Default |
| --- | --- | --- |
| Typeface | `--os-font` | Apple system font, Segoe UI, system sans-serif |
| Page and section headings | One h1, then h2 | 26–34 px and 18 px, semibold |
| Body, controls and metadata | Use tabular numbers for quantities and dates | 15 px, 14 px and 12–13 px |
| Text and supporting text | `--os-ink`, `--os-muted` | #191d25 and #616977 |
| Canvas, navigation and surfaces | `--os-canvas`, `--os-sidebar`, `--os-surface` | #f6f7f9, #edf0f5 and white |
| Dividers and field borders | `--os-line`, `--os-control` | #dfe3e9 and #cfd4dd |
| Action, hover and selection | `--os-blue`, `--os-hover`, `--os-selection` | #0865d8, #0756b9 and #dceaff |
| Keyboard focus | `--os-focus` | 3 px outline with 2 px offset |
| Corners | `--os-radius`, `--os-field` | 14 px surfaces and 8 px fields |
| Separation | `--os-shadow` and a fine border | Subtle at rest, stronger for dialogs |
| Spacing | Start from 4 px increments | 8 px related controls, 12–16 px groups, 24 px sections |

## Navigation and controls

- At 1150 px and wider, the sidebar uses 228 px. Its toggle remembers the desktop choice on this browser. Narrower windows use a compact header with a temporary menu. With the sidebar open, the page title and actions stay pinned. With the sidebar closed or on smaller screens, only the compact navigation bar stays pinned. Use `--os-bar-height` for any additional sticky offsets so keyboard focus and local navigation stay clear. Keep the current destination visible with `aria-current="page"`. Escape closes the menu and returns focus to the toggle.
- See the navigation after scrolling on [desktop](images/sticky-desktop.png) and [mobile](images/sticky-mobile.png).
- Use links for navigation and buttons for actions. Pair familiar icons with text. Give icon-only controls accessible names and hide decorative SVGs from screen readers. Draw navigation icons on a 24 × 24 grid with rounded strokes.
- Use segmented controls for a short set of related views. Give the selection a white surface on a grey track. Use `aria-pressed` for toggle buttons. For tab panels implement arrow-key navigation and `aria-selected`.
- Use visible field labels. Keep units, dates, deck numbers and record names near the values they describe. Use the shared [column chooser](../app/web/data/columns.js) when users need to customise a register. Hiding a column must preserve its data.
- Keep wide tables and drawings in their own scrolling containers. Let filters and actions wrap. Aim for 44 px tap targets on touch layouts. At 720 px and below, use 14 px page gutters. Check at 200% zoom.
- Keep keyboard focus visible. Make the full workflow possible with the keyboard. When a dialog closes, return focus to the trigger. Respect reduced motion. Aim for WCAG AA contrast, including 4.5:1 for normal text.

![Ship plans with primary controls above the drawing and a separate directory](images/ship-plans.png)

## Equipment plans

- Use local SVG linework with keyboard-accessible controls. Keep the printed identifiers and mark uncertain ones. Use a visible label as well as a colour or status dot.
- Keep the selected position in sync with its record in the existing register. Separate drawing labels from register IDs when a winch has several drums. Use the same editor and history for both views.
- Preserve port and starboard when rotating a plan for a narrow screen. Keep labels upright, indicate bow direction and restore the original orientation for printing.

[Mooring winches with sample assignments](images/mooring-winches.png) · [Car deck fans](images/car-deck-fans.png)

[Fan notes and a sample job](images/fan-work.png) · [Deck 7 fire plan](images/fire-deck-7.png)

- Use the selected equipment's permanent key to resolve its directory record. Display shared notes and link to the original Chief’s Log Book job. Keep rope work separate from winch work.
- When switching plan sources, preserve the coordinate system for the deck. Check the original PDF link, SVG export and off-hull callouts for each source.

## Status and safety

- Use plain text alongside colour. Preserve the meaning of safety colours, port and starboard markings, deadlines and plan symbols. Keep drawing dates and reference-only notices visible. Leave official drawings and print geometry intact.
- Distinguish an empty register from an empty search, loading, an unavailable host and failed saves. State what happened and what the user can do. A connected host alone does not confirm a saved record.
- Keep unsaved input available after a failed request. Label destructive actions explicitly and explain any irreversible effect before confirmation.
- Keep screen styling inside `@media screen`. In print preview check that the navigation disappears, the left margin resets, repeated headings fit and critical notes remain legible.

## Before shipping a visible change

- Run the normal checks in the [README](../README.md). With Playwright and Chromium available in a development environment, run `node scripts/check-ui.cjs`. Set `CHROMIUM_PATH` to use an existing Chromium executable. These are optional development tools. The shipped app needs neither package.
- The browser check uses an in-memory database. It exercises the overview and every destination at 1440, 1150, 820, 390 and 320 px, keyboard dismissal, sidebar persistence, host status and print margins.
- Manually check the main task, empty and error states, dialogs, zoom and any printed output. Include one or two actual screenshots with the review. Use sample records and omit personal or operational data. Update the reference images when a shared pattern changes.
