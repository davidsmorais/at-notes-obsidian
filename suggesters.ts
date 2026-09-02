import { AbstractInputSuggest, App, TFile, TFolder, prepareFuzzySearch } from "obsidian";

/** Folder-path autocomplete for a text/search input. */
export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	private input: HTMLInputElement;

	constructor(app: App, inputEl: HTMLInputElement) {
		super(app, inputEl);
		this.input = inputEl;
	}

	getSuggestions(query: string): TFolder[] {
		const search = prepareFuzzySearch(query.trim());
		const folders = this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder);
		const scored: { folder: TFolder; score: number }[] = [];
		for (const folder of folders) {
			const path = folder.path === "/" ? "" : folder.path;
			if (!query.trim()) {
				scored.push({ folder, score: -path.length });
				continue;
			}
			const m = search(path);
			if (m) scored.push({ folder, score: m.score });
		}
		return scored
			.sort((a, b) => b.score - a.score)
			.slice(0, 50)
			.map((s) => s.folder);
	}

	renderSuggestion(folder: TFolder, el: HTMLElement): void {
		el.setText(folder.path === "/" ? "/ (vault root)" : folder.path);
	}

	selectSuggestion(folder: TFolder): void {
		const value = folder.path === "/" ? "" : folder.path;
		this.setValue(value);
		this.input.trigger("input");
		this.close();
	}
}

/** Markdown-file autocomplete, biased toward the configured template folders. */
export class TemplateFileSuggest extends AbstractInputSuggest<TFile> {
	private input: HTMLInputElement;

	constructor(app: App, inputEl: HTMLInputElement) {
		super(app, inputEl);
		this.input = inputEl;
	}

	private templateRoots(): string[] {
		const roots: string[] = [];
		const templater = (this.app as any).plugins?.plugins?.["templater-obsidian"];
		const templaterFolder = templater?.settings?.templates_folder;
		if (templaterFolder) roots.push(String(templaterFolder));
		const core = (this.app as any).internalPlugins?.plugins?.["templates"]?.instance?.options
			?.folder;
		if (core) roots.push(String(core));
		return roots;
	}

	getSuggestions(query: string): TFile[] {
		const search = prepareFuzzySearch(query.trim());
		const roots = this.templateRoots();
		const files = this.app.vault.getMarkdownFiles();
		const scored: { file: TFile; score: number }[] = [];
		for (const file of files) {
			const inRoot = roots.some(
				(r) => file.path === r || file.path.startsWith(r.replace(/\/?$/, "/")),
			);
			if (!query.trim()) {
				if (inRoot) scored.push({ file, score: -file.path.length });
				continue;
			}
			const m = search(file.path);
			if (m) scored.push({ file, score: m.score + (inRoot ? 1 : 0) });
		}
		return scored
			.sort((a, b) => b.score - a.score)
			.slice(0, 50)
			.map((s) => s.file);
	}

	renderSuggestion(file: TFile, el: HTMLElement): void {
		el.setText(file.path);
	}

	selectSuggestion(file: TFile): void {
		this.setValue(file.path);
		this.input.trigger("input");
		this.close();
	}
}
