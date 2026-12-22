# At Notes

Type `@` in the editor to link or create notes — a mashup of QuickAdd (folder → template on
create) and Natural Language Dates (link today/this week).

## Install

**From the community directory** (once listed): Settings → Community plugins → Browse → search "At Notes".

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](../../releases/latest) into `<your vault>/.obsidian/plugins/at-notes/`, then turn the plugin on under Settings → Community plugins.

## Behaviour

| You type | What happens |
| --- | --- |
| `@org`, `@proj` | The query prefixes a folder name (`Organizations`, `Projects`) → lists that folder's notes directly, top-level first. |
| `@pr` | Ambiguous prefix (`Projects`, `Priorities`) → shows a row per matching folder; pick one to drill in (`@Projects/`). |
| `@proj foo` / `@Projects/foo` | Scoped to `Projects`, filtered to `foo`. Offers **Create "foo" in Projects** with the mapped template. |
| `@People/jane` | Real folder, no template mapping → scopes to it, creates with no template. |
| `@Newthing/foo` | Folder doesn't exist yet → still offers create (folder is made on use); template applied if `Newthing` is a configured mapping. |
| `@booker` | Doesn't prefix any folder → vault-wide fuzzy search by note name. Offers **Create "booker"** in the default folder if there's no exact match. |
| `@today`, `@tomorrow`, `@this week`, `@next friday` | Resolves the date (via Natural Language Dates Redux if present) and links the daily or weekly periodic note, creating it if missing. |

Folder matching is **prefix-based both ways** (`@org` → `Organizations`, `@organizations` → `Organizations`). It is not fuzzy: `@person` will *not* match the `People` folder — type `@peop` or use `@People/`.

Selecting an item replaces the `@…` text with `[[Folder/Note Name|Note Name]]` (the alias is
dropped for root-level notes). New notes are created in the background — the cursor stays where
it is.

## Settings

- **Trigger symbol** — default `@`.
- **Default new-note folder** — where folderless `@name` creates land. Empty = vault root.
- **Create daily/weekly note if missing** — toggle.
- **Search subfolders** — when a folder is scoped, include its subfolders.
- **Use Iconic icons** — show the [Iconic](https://github.com/gfxholo/iconic) plugin's folder/file icons and colors in the dropdown (no effect if Iconic isn't installed).
- **Set title frontmatter on create** — after templating, set the new note's `title` property to its name.
- **Minimum characters** — before suggestions appear.
- **Directory templates** — folder → template-note mappings. Subfolders inherit the closest ancestor mapping.

## Iconic integration

If the [Iconic](https://github.com/gfxholo/iconic) plugin is installed, each directory shown in
the dropdown (folder rows, the folder path beside a note, the target-folder pill on *Create*
rows) is rendered with the folder's Iconic icon and color. Notes use their own Iconic icon
where one applies. Icons are resolved from Iconic's explicit assignments and its folder/file
rules. Turn it off with the **Use Iconic icons** setting.

## Playing nice with other autocomplete plugins

Several plugins register an editor suggester that also claims `@` — **Various Complements**,
**Natural Language Dates Redux** (its `Enable autosuggest` option), etc. Obsidian gives the
first-registered suggester that accepts the keystroke the popup, so those can shadow At Notes
and you'd see *no* dropdown.

At Notes works around this by moving itself to the **front** of Obsidian's suggester list on
load (and on note switches), so the trigger symbol is always handled here. If you still see a
conflict, disable the other plugin's `@`/autosuggest behaviour or change the trigger symbol in
At Notes' settings. At Notes still calls NLD Redux's date parser for phrases like `@next friday`;
it just doesn't need its UI.

## Templater

New notes are created by copying the mapped template file, then running Templater's
`overwrite_file_commands` in place if the content contains `<% … %>`. Don't map the same folder
in both At Notes and Templater's *folder templates* — you'll get the template applied twice.

## Build

```bash
npm install
npm run build   # or: npm run dev  (watch)
```

## Releasing

Bump `version` in `manifest.json`, add it to `versions.json`, commit, then push a tag with the same version (no `v`):

```bash
git tag -a 1.0.1 -m "1.0.1"
git push origin 1.0.1
```

GitHub Actions builds the plugin and creates a draft release with `main.js`, `manifest.json` and `styles.css`. Add notes and publish it.

## License

[MIT](LICENSE)
