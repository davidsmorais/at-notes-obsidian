import {
	App,
	Editor,
	EditorPosition,
	EditorSuggest,
	EditorSuggestContext,
	EditorSuggestTriggerInfo,
	Notice,
	Plugin,
	TFile,
	TFolder,
	normalizePath,
	prepareFuzzySearch,
	setIcon,
} from "obsidian";
import {
	appHasDailyNotesPluginLoaded,
	appHasWeeklyNotesPluginLoaded,
	createDailyNote,
	createWeeklyNote,
	getAllDailyNotes,
	getAllWeeklyNotes,
	getDailyNote,
	getWeeklyNote,
} from "obsidian-daily-notes-interface";
import {
	AtNotesSettings,
	AtNotesSettingTab,
	DEFAULT_SETTINGS,
} from "./settings";

type PeriodicKind = "daily" | "weekly";

interface NoteSuggestion {
	kind: "note";
	file: TFile;
}
interface CreateSuggestion {
	kind: "create";
	name: string;
	folder: string;
	templatePath: string | null;
	folderExists: boolean;
}
interface DateSuggestion {
	kind: "date";
	phrase: string;
	periodic: PeriodicKind;
	label: string;
	jsDate: number;
}
interface FolderSuggestion {
	kind: "folder";
	name: string;
	path: string;
}
interface HintSuggestion {
	kind: "hint";
	text: string;
}
type AtSuggestion =
	| NoteSuggestion
	| CreateSuggestion
	| DateSuggestion
	| FolderSuggestion
	| HintSuggestion;

interface IconicResult {
	icon: string | null;
	color: string | null;
}

/** Iconic's 8 theme colors map to Obsidian CSS vars; the rest are its palette names. */
const ICONIC_COLORS: Record<string, string> = {
	red: "var(--color-red)",
	orange: "var(--color-orange)",
	yellow: "var(--color-yellow)",
	green: "var(--color-green)",
	cyan: "var(--color-cyan)",
	blue: "var(--color-blue)",
	purple: "var(--color-purple)",
	pink: "var(--color-pink)",
	gray: "var(--color-base-70)",
	grey: "var(--color-base-70)",
	slate: "#64748b",
	violet: "#7c3aed",
	amber: "#d97706",
	emerald: "#059669",
	indigo: "#4f46e5",
	rose: "#e11d48",
	sky: "#0284c7",
	teal: "#0d9488",
	lime: "#65a30d",
	fuchsia: "#c026d3",
};

function iconicColor(c: string): string | null {
	if (!c) return null;
	if (/^(#|rgb|hsl|var\()/i.test(c)) return c;
	return ICONIC_COLORS[c.toLowerCase()] ?? null;
}

const PURE_DATE_WORDS = [
	"today",
	"now",
	"tonight",
	"tomorrow",
	"yesterday",
	"this week",
	"next week",
	"last week",
];

export default class AtNotesPlugin extends Plugin {
	settings: AtNotesSettings = DEFAULT_SETTINGS;
	suggest!: AtSuggest;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.suggest = new AtSuggest(this.app, this);
		this.registerEditorSuggest(this.suggest);
		this.addSettingTab(new AtNotesSettingTab(this.app, this));

		// Obsidian checks EditorSuggests in registration order and the first whose
		// onTrigger returns non-null wins. Other autocomplete plugins (Various
		// Complements, etc.) also claim "@" and would shadow us. Move ourselves to
		// the front so the trigger symbol is always ours.
		this.app.workspace.onLayoutReady(() => this.claimPriority());
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				this.claimPriority();
				this.suggest.clearIconCache();
			}),
		);
	}

	private claimPriority(): void {
		const es: any = (this.app.workspace as any).editorSuggest;
		const list: any[] = es?.suggests;
		if (!Array.isArray(list) || list[0] === this.suggest) return;
		const i = list.indexOf(this.suggest);
		if (i > 0) {
			list.splice(i, 1);
			list.unshift(this.suggest);
		}
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/* ------------------------------------------------------------------ */
	/* Note creation                                                       */
	/* ------------------------------------------------------------------ */

	async createNote(
		name: string,
		folder: string,
		templatePath: string | null,
	): Promise<TFile> {
		const dir = folder ? normalizePath(folder) : "";
		const targetPath = normalizePath(`${dir ? dir + "/" : ""}${name}.md`);

		const existing = this.app.vault.getAbstractFileByPath(targetPath);
		if (existing instanceof TFile) return existing;

		if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
			await this.app.vault.createFolder(dir).catch(() => undefined);
		}

		let content = "";
		if (templatePath) {
			const tmpl = this.app.vault.getAbstractFileByPath(normalizePath(templatePath));
			if (tmpl instanceof TFile) {
				content = await this.app.vault.read(tmpl);
			} else {
				new Notice(`At Notes: template not found — ${templatePath}`);
			}
		}

		const file = await this.app.vault.create(targetPath, content);

		// Run Templater commands in place if the template still contains any.
		if (templatePath) {
			try {
				const fresh = await this.app.vault.read(file);
				if (/<%/.test(fresh)) {
					const templater = (this.app as any).plugins?.plugins?.[
						"templater-obsidian"
					];
					const tp = templater?.templater;
					if (tp?.overwrite_file_commands) {
						await tp.overwrite_file_commands(file);
					}
				}
			} catch (e) {
				console.error("[at-notes] Templater processing failed", e);
			}
		}

		if (this.settings.setTitleFrontmatter) {
			try {
				await this.app.fileManager.processFrontMatter(file, (fm) => {
					if ("title" in fm) fm.title = name;
				});
			} catch {
				/* no frontmatter / not writable — ignore */
			}
		}

		new Notice(`Created ${name}`);
		return file;
	}

	/* ------------------------------------------------------------------ */
	/* Periodic notes                                                      */
	/* ------------------------------------------------------------------ */

	async resolvePeriodicNote(kind: PeriodicKind, jsDate: number): Promise<TFile> {
		const m = (window as any).moment(jsDate);

		if (kind === "weekly") {
			if (!appHasWeeklyNotesPluginLoaded()) {
				throw new Error(
					"Weekly notes are not configured — enable them in Periodic Notes.",
				);
			}
			let file = getWeeklyNote(m, getAllWeeklyNotes() as any);
			if (!file && this.settings.createPeriodicNotes) {
				file = await createWeeklyNote(m);
			}
			if (!file) throw new Error("Weekly note does not exist.");
			return file;
		}

		if (!appHasDailyNotesPluginLoaded()) {
			throw new Error(
				"Daily notes are not configured — enable Daily Notes or Periodic Notes.",
			);
		}
		let file = getDailyNote(m, getAllDailyNotes() as any);
		if (!file && this.settings.createPeriodicNotes) {
			file = await createDailyNote(m);
		}
		if (!file) throw new Error("Daily note does not exist.");
		return file;
	}
}

/* ---------------------------------------------------------------------- */
/* The @ suggester                                                         */
/* ---------------------------------------------------------------------- */

class AtSuggest extends EditorSuggest<AtSuggestion> {
	plugin: AtNotesPlugin;

	constructor(app: App, plugin: AtNotesPlugin) {
		super(app);
		this.plugin = plugin;
		this.limit = 20;
		this.setInstructions([
			{ command: "↑↓", purpose: "navigate" },
			{ command: "↵", purpose: "link / create" },
			{ command: "esc", purpose: "dismiss" },
		]);
	}

	onTrigger(
		cursor: EditorPosition,
		editor: Editor,
	): EditorSuggestTriggerInfo | null {
		const trig = this.plugin.settings.trigger || "@";

		// Scan the current line, up to the cursor, for the last trigger symbol.
		// Line-scan (rather than relying on this.context) keeps the suggester
		// working even if the popup was dismissed mid-query.
		const sub = editor.getLine(cursor.line).slice(0, cursor.ch);
		const idx = sub.lastIndexOf(trig);
		if (idx < 0) return null;

		// Don't fire mid-word: a letter / digit / backtick / trigger right
		// before the symbol means this is not a fresh @-mention.
		const before = idx > 0 ? sub[idx - 1] : "";
		if (before && /[`\w]/.test(before)) return null;
		if (before === trig) return null;

		const query = sub.slice(idx + trig.length);
		if (query.length > 80) return null;
		if (query.startsWith(" ")) return null; // "@ 3pm" — trigger used as prose
		if (query.includes(trig) || query.includes("]]")) return null;
		if (query.length < this.plugin.settings.minChars) return null;

		return { start: { line: cursor.line, ch: idx }, end: cursor, query };
	}

	getSuggestions(context: EditorSuggestContext): AtSuggestion[] {
		const q = context.query.trim();
		const out: AtSuggestion[] = [];

		// 1. Natural-language date
		const dateSug = this.resolveDate(q);
		if (dateSug) {
			out.push(dateSug);
			if (this.isPureDatePhrase(q)) return out;
		}

		// 2. Folder-scoped ("@Folder/name")
		const slash = q.lastIndexOf("/");
		if (slash >= 0) {
			const folderPart = q.slice(0, slash).trim().replace(/\/+$/, "");
			const namePart = q.slice(slash + 1).trim();
			const folder = this.resolveFolder(folderPart);
			const folderPath = folder ? folder.path : normalizePath(folderPart || "/");
			return this.folderScopedSuggestions(out, folder, folderPath, namePart);
		}

		// 3. No slash but the query prefixes a directory name ("@org", "@proj")
		const dirs = this.matchDirs(q);
		if (dirs.length === 1 || (dirs.length > 1 && dirs[0].nameFilter !== "")) {
			const d = dirs[0];
			const folder = this.app.vault.getAbstractFileByPath(d.path);
			return this.folderScopedSuggestions(
				out,
				folder instanceof TFolder ? folder : null,
				d.path,
				d.nameFilter,
			);
		}
		if (dirs.length > 1) {
			for (const d of dirs.slice(0, 6)) {
				out.push({ kind: "folder", name: d.name, path: d.path });
			}
			for (const f of this.fuzzyFiles(this.app.vault.getMarkdownFiles(), q).slice(0, 6)) {
				out.push({ kind: "note", file: f });
			}
			return out;
		}

		// 4. Vault-wide
		const matched = this.fuzzyFiles(this.app.vault.getMarkdownFiles(), q);
		const exact = matched.find((f) => f.basename.toLowerCase() === q.toLowerCase());
		for (const f of matched.slice(0, 15)) out.push({ kind: "note", file: f });
		if (q && !exact) {
			const folder = this.plugin.settings.defaultNewNoteFolder;
			out.push({
				kind: "create",
				name: q,
				folder,
				templatePath: this.templateFor(folder || "/"),
				folderExists: true,
			});
		}
		if (out.length === 0) {
			out.push({
				kind: "hint",
				text: q ? `No matches for "${q}"` : "Type to search or create notes…",
			});
		}
		return out;
	}

	renderSuggestion(item: AtSuggestion, el: HTMLElement): void {
		el.addClass("at-notes-suggestion");
		const main = el.createDiv({ cls: "at-notes-main" });
		const icon = main.createSpan({ cls: "at-notes-icon" });

		if (item.kind === "hint") {
			setIcon(icon, "search");
			main.createSpan({ cls: "at-notes-title", text: item.text });
			return;
		}

		if (item.kind === "folder") {
			this.applyIcon(icon, this.iconicIcon(item.path, "folder"), "folder");
			main.createSpan({ cls: "at-notes-title", text: item.name });
			const aside = el.createDiv({ cls: "at-notes-aside" });
			aside.createSpan({ cls: "at-notes-pill", text: `${item.path}/…` });
			return;
		}

		if (item.kind === "note") {
			this.applyIcon(icon, this.iconicIcon(item.file.path, "file"), "file-text");
			main.createSpan({ cls: "at-notes-title", text: item.file.basename });
			const parent = item.file.parent?.path;
			if (parent && parent !== "/") {
				const aside = el.createDiv({ cls: "at-notes-aside" });
				this.applyIcon(
					aside.createSpan({ cls: "at-notes-aside-icon" }),
					this.iconicIcon(parent, "folder"),
					"folder",
				);
				aside.createSpan({ text: parent });
			}
			return;
		}

		if (item.kind === "create") {
			setIcon(icon, "plus");
			main.createSpan({ cls: "at-notes-title", text: `Create "${item.name}"` });
			const aside = el.createDiv({ cls: "at-notes-aside" });
			const pill = aside.createSpan({ cls: "at-notes-pill" });
			if (item.folder) {
				this.applyIcon(
					pill.createSpan({ cls: "at-notes-aside-icon" }),
					this.iconicIcon(item.folder, "folder"),
					"folder",
				);
			}
			pill.createSpan({ text: item.folder || "vault root" });
			if (item.templatePath) {
				aside.createSpan({
					cls: "at-notes-pill at-notes-pill-accent",
					text: "Template",
				});
			}
			return;
		}

		setIcon(icon, "calendar");
		main.createSpan({ cls: "at-notes-title", text: `Link "${item.phrase}"` });
		const aside = el.createDiv({ cls: "at-notes-aside" });
		aside.createSpan({ cls: "at-notes-pill", text: item.label });
		aside.createSpan({
			cls: "at-notes-pill at-notes-pill-accent",
			text: item.periodic === "weekly" ? "Weekly" : "Daily",
		});
	}

	async selectSuggestion(item: AtSuggestion): Promise<void> {
		const ctx = this.context;
		if (!ctx) return;
		if (item.kind === "hint") return;

		// Drill into a folder: rewrite "@org" → "@Organizations/" and let the
		// suggester re-open on the scoped query.
		if (item.kind === "folder") {
			const trig = this.plugin.settings.trigger || "@";
			const text = `${trig}${item.path}/`;
			ctx.editor.replaceRange(text, ctx.start, ctx.end);
			ctx.editor.setCursor({
				line: ctx.start.line,
				ch: ctx.start.ch + text.length,
			});
			return;
		}

		try {
			let link: string;
			if (item.kind === "note") {
				link = this.makeLink(item.file.path, item.file.basename);
			} else if (item.kind === "create") {
				const file = await this.plugin.createNote(
					item.name,
					item.folder,
					item.templatePath,
				);
				link = this.makeLink(file.path, file.basename);
			} else {
				const file = await this.plugin.resolvePeriodicNote(
					item.periodic,
					item.jsDate,
				);
				link = this.makeLink(file.path, file.basename);
			}

			ctx.editor.replaceRange(link, ctx.start, ctx.end);
			ctx.editor.setCursor({
				line: ctx.start.line,
				ch: ctx.start.ch + link.length,
			});
		} catch (e) {
			console.error("[at-notes]", e);
			new Notice(`At Notes: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/* ---------------------------- helpers ---------------------------- */

	/** Build suggestions for a resolved (or intended) folder + optional name filter. */
	private folderScopedSuggestions(
		out: AtSuggestion[],
		folder: TFolder | null,
		folderPath: string,
		namePart: string,
	): AtSuggestion[] {
		const templatePath = this.templateFor(folderPath);
		const inFolder = this.notesInFolder(
			folder,
			this.plugin.settings.recurseFolders,
		);
		const matched = namePart
			? this.fuzzyFiles(inFolder, namePart)
			: inFolder.sort((a, b) => {
					const depth = a.path.split("/").length - b.path.split("/").length;
					return depth !== 0 ? depth : b.stat.mtime - a.stat.mtime;
				});
		const exact = matched.find(
			(f) => f.basename.toLowerCase() === namePart.toLowerCase(),
		);

		if (namePart && !exact) {
			out.push({
				kind: "create",
				name: namePart,
				folder: folderPath === "/" ? "" : folderPath,
				templatePath,
				folderExists: !!folder,
			});
		}
		for (const f of matched.slice(0, 15)) out.push({ kind: "note", file: f });

		if (out.length === 0) {
			out.push({
				kind: "hint",
				text: folder
					? `No notes in ${folderPath}`
					: `${folderPath} doesn't exist yet`,
			});
		}
		return out;
	}

	/** Top-level folders plus any configured template directory. */
	private dirCandidates(): { path: string; name: string; configured: boolean }[] {
		const configured = new Set(
			this.plugin.settings.directoryTemplates
				.map((d) => normalizePath(d.folder || "").toLowerCase())
				.filter(Boolean),
		);
		const seen = new Map<string, { path: string; name: string; configured: boolean }>();
		for (const f of this.app.vault.getAllLoadedFiles()) {
			if (!(f instanceof TFolder) || f.path === "/") continue;
			const isConfigured = configured.has(f.path.toLowerCase());
			const topLevel = !f.path.includes("/");
			if (!topLevel && !isConfigured) continue;
			seen.set(f.path.toLowerCase(), {
				path: f.path,
				name: f.name,
				configured: isConfigured,
			});
		}
		return [...seen.values()];
	}

	/**
	 * Directories whose name the query prefixes ("@org" → Organizations) or
	 * whose name prefixes the query ("@media notes" → Media, filter "notes").
	 */
	private matchDirs(
		token: string,
	): { path: string; name: string; configured: boolean; nameFilter: string }[] {
		const t = token.toLowerCase().trim();
		if (t.length < 2) return [];
		const res: {
			path: string;
			name: string;
			configured: boolean;
			nameFilter: string;
		}[] = [];
		for (const c of this.dirCandidates()) {
			const n = c.name.toLowerCase();
			if (n.startsWith(t)) {
				res.push({ ...c, nameFilter: "" });
			} else if (t === n || t.startsWith(n + " ")) {
				res.push({ ...c, nameFilter: token.trim().slice(n.length).trim() });
			}
		}
		res.sort((a, b) => {
			if (a.configured !== b.configured) return a.configured ? -1 : 1;
			const ax = a.name.toLowerCase() === t ? 0 : 1;
			const bx = b.name.toLowerCase() === t ? 0 : 1;
			if (ax !== bx) return ax - bx;
			return a.name.length - b.name.length;
		});
		return res;
	}

	/* ---- Iconic integration ---- */

	private iconicCache = new Map<string, IconicResult | null>();

	clearIconCache(): void {
		this.iconicCache.clear();
	}

	/** Icon + color the Iconic plugin would show for a file/folder path, if any. */
	private iconicIcon(path: string, page: "file" | "folder"): IconicResult | null {
		if (!this.plugin.settings.useIconicIcons) return null;
		const ic: any = (this.app as any).plugins?.plugins?.["iconic"];
		if (!ic?.getFileItem) return null;

		const key = `${page}:${path}`;
		if (this.iconicCache.has(key)) return this.iconicCache.get(key) ?? null;

		let result: IconicResult | null = null;
		try {
			const item = ic.getFileItem(path);
			const id = item?.id ?? path;

			// 1. Explicit per-path icon.
			if (item?.icon || item?.color) {
				result = { icon: item.icon ?? null, color: item.color ?? null };
			}
			// 2. Cached ruling (populated once Iconic has rendered the item).
			if (!result) {
				const cached = ic.ruleManager?.checkRuling?.(page, id);
				if (cached?.icon || cached?.color) {
					result = { icon: cached.icon ?? null, color: cached.color ?? null };
				}
			}
			// 3. Evaluate the rules ourselves (the cache is sparse for
			//    folders that haven't been shown in the file explorer yet).
			if (!result) {
				const rules: any[] = ic.ruleManager?.getRules?.(page) ?? [];
				const base = path.split("/").pop() ?? path;
				for (const r of rules) {
					if (this.iconicRuleMatches(path, base, r) && (r.icon || r.color)) {
						result = { icon: r.icon ?? null, color: r.color ?? null };
						break;
					}
				}
			}
		} catch {
			/* Iconic internals changed / not ready — fall back to generic icons */
		}

		this.iconicCache.set(key, result);
		return result;
	}

	private iconicRuleMatches(path: string, name: string, rule: any): boolean {
		if (!rule || rule.enabled === false) return false;
		const conds: any[] = rule.conditions ?? [];
		if (!conds.length) return false;

		const test = (c: any): boolean => {
			const val = String(c?.value ?? "");
			const op = c?.operator ?? "contains";
			let subject: string;
			switch (c?.source) {
				case "name":
					subject = name;
					break;
				case "tree": {
					// Segment-aligned containment against the full path.
					const hay = `/${path}/`;
					const seg = `/${val}/`;
					if (op === "contains" || op === "is") return hay.includes(seg);
					if (op === "!contains") return !hay.includes(seg);
					subject = path;
					break;
				}
				case "path":
				default:
					subject = path;
					break;
			}
			switch (op) {
				case "is":
					return subject === val;
				case "!is":
					return subject !== val;
				case "contains":
					return subject.includes(val);
				case "!contains":
					return !subject.includes(val);
				case "startsWith":
					return subject.startsWith(val);
				case "endsWith":
					return subject.endsWith(val);
				default:
					return false;
			}
		};

		return rule.match === "any" ? conds.some(test) : conds.every(test);
	}

	private applyIcon(
		el: HTMLElement,
		ii: IconicResult | null,
		fallback: string,
	): void {
		const name = ii?.icon ?? null;
		if (name && /^[a-z0-9-]+$/i.test(name)) {
			setIcon(el, name);
			if (el.childElementCount === 0 && name.startsWith("lucide-")) {
				setIcon(el, name.slice("lucide-".length));
			}
			if (el.childElementCount === 0) setIcon(el, fallback);
		} else if (name) {
			el.setText(name); // emoji
			el.addClass("at-notes-emoji");
		} else {
			setIcon(el, fallback);
		}
		const color = ii?.color ? iconicColor(ii.color) : null;
		if (color) {
			el.style.setProperty("--at-notes-icon-color", color);
			el.addClass("at-notes-colored");
		}
	}

	private makeLink(path: string, basename: string): string {
		const linktext = path.replace(/\.md$/i, "");
		return linktext === basename
			? `[[${basename}]]`
			: `[[${linktext}|${basename}]]`;
	}

	private fuzzyFiles(files: TFile[], query: string): TFile[] {
		if (!query) {
			return files
				.slice()
				.sort((a, b) => b.stat.mtime - a.stat.mtime)
				.slice(0, 15);
		}
		const search = prepareFuzzySearch(query);
		const scored: { f: TFile; score: number }[] = [];
		for (const f of files) {
			const m = search(f.basename) ?? search(f.path);
			if (m) scored.push({ f, score: m.score });
		}
		return scored.sort((a, b) => b.score - a.score).map((s) => s.f);
	}

	private resolveFolder(part: string): TFolder | null {
		if (!part) return this.app.vault.getRoot();
		const norm = normalizePath(part).toLowerCase();
		const folders = this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder);

		const exact = folders.find((f) => f.path.toLowerCase() === norm);
		if (exact) return exact;

		// Fuzzy: "@org/acme" → Organizations
		const dm = this.matchDirs(part);
		if (dm.length) {
			const hit = this.app.vault.getAbstractFileByPath(dm[0].path);
			if (hit instanceof TFolder) return hit;
		}

		const base = norm.split("/").pop() ?? norm;
		const byName = folders
			.filter((f) => f.name.toLowerCase() === base)
			.sort(
				(a, b) => a.path.split("/").length - b.path.split("/").length,
			);
		return byName[0] ?? null;
	}

	private notesInFolder(folder: TFolder | null, recurse: boolean): TFile[] {
		if (!folder) return [];
		const out: TFile[] = [];
		const walk = (fld: TFolder) => {
			for (const child of fld.children) {
				if (child instanceof TFile && child.extension === "md") {
					out.push(child);
				} else if (child instanceof TFolder && recurse) {
					walk(child);
				}
			}
		};
		walk(folder);
		return out;
	}

	private templateFor(folderPath: string): string | null {
		const norm = normalizePath(folderPath || "/").toLowerCase();
		const normBase = norm.split("/").pop() ?? norm;
		let best: { template: string; len: number } | null = null;
		for (const dt of this.plugin.settings.directoryTemplates) {
			if (!dt.folder || !dt.template) continue;
			const f = normalizePath(dt.folder).toLowerCase();
			const fBase = f.split("/").pop() ?? f;
			const match =
				norm === f || norm.startsWith(f + "/") || normBase === fBase;
			if (match && (!best || f.length > best.len)) {
				best = { template: dt.template, len: f.length };
			}
		}
		return best?.template ?? null;
	}

	private resolveDate(q: string): DateSuggestion | null {
		if (!q || q.includes("/")) return null;
		const lc = q.toLowerCase();
		const weekly =
			/\bweek\b/.test(lc) || /^w\d{1,2}$/.test(lc);

		let d: Date | null = null;
		const nld = (this.app as any).plugins?.plugins?.["nldates-redux"];
		if (nld?.parseDate) {
			try {
				const r = nld.parseDate(q);
				const mo = r?.moment;
				if (mo && typeof mo.isValid === "function" && mo.isValid()) {
					d = mo.toDate();
				} else if (r instanceof Date) {
					d = r;
				}
			} catch {
				/* ignore parse errors */
			}
		}
		if (!d) d = this.builtinDate(lc);
		if (!d) return null;

		const m = (window as any).moment(d);
		const label = weekly
			? m.format("gggg [W]ww")
			: m.format("YYYY-MM-DD (ddd)");
		return {
			kind: "date",
			phrase: q,
			periodic: weekly ? "weekly" : "daily",
			label,
			jsDate: d.getTime(),
		};
	}

	private builtinDate(lc: string): Date | null {
		const now = Date.now();
		const day = 86_400_000;
		const map: Record<string, number> = {
			today: 0,
			now: 0,
			tonight: 0,
			tomorrow: day,
			yesterday: -day,
			"this week": 0,
			"next week": 7 * day,
			"last week": -7 * day,
		};
		return lc in map ? new Date(now + map[lc]) : null;
	}

	private isPureDatePhrase(q: string): boolean {
		const lc = q.toLowerCase().trim();
		if (PURE_DATE_WORDS.includes(lc)) return true;
		return (
			/^(next|last|this)\s+\w+$/.test(lc) ||
			/^in\s+\d+\s+\w+$/.test(lc) ||
			/^\d+\s+\w+\s+ago$/.test(lc)
		);
	}
}
