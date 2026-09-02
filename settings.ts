import { App, PluginSettingTab, Setting, normalizePath } from "obsidian";
import type AtNotesPlugin from "./main";
import { FolderSuggest, TemplateFileSuggest } from "./suggesters";

export interface DirectoryTemplate {
	/** Vault-relative folder path, e.g. "Projects". */
	folder: string;
	/** Vault-relative path to the template note, e.g. "Templates/Project Template.md". */
	template: string;
}

export interface AtNotesSettings {
	/** Character(s) that open the suggester. Single punctuation char recommended. */
	trigger: string;
	/** Folder used when creating a note from a folderless query (e.g. "@foobar"). "" = vault root. */
	defaultNewNoteFolder: string;
	/** Directory -> template mappings. Subfolders inherit the closest ancestor mapping. */
	directoryTemplates: DirectoryTemplate[];
	/** Create the daily/weekly note if it does not exist yet when linking a date. */
	createPeriodicNotes: boolean;
	/** When a folder is scoped, also search its subfolders. */
	recurseFolders: boolean;
	/** Minimum characters after the trigger before suggestions appear. */
	minChars: number;
	/** Also try to set the new note's `title` frontmatter field to its name after templating. */
	setTitleFrontmatter: boolean;
	/** Use the Iconic plugin's file/folder icons + colors in the dropdown. */
	useIconicIcons: boolean;
}

export const DEFAULT_SETTINGS: AtNotesSettings = {
	trigger: "@",
	defaultNewNoteFolder: "",
	directoryTemplates: [],
	createPeriodicNotes: true,
	recurseFolders: true,
	minChars: 0,
	setTitleFrontmatter: false,
	useIconicIcons: true,
};

export class AtNotesSettingTab extends PluginSettingTab {
	plugin: AtNotesPlugin;

	constructor(app: App, plugin: AtNotesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		const nld = (this.app as any).plugins?.plugins?.["nldates-redux"];
		if (nld?.settings?.isAutosuggestEnabled && this.plugin.settings.trigger === "@") {
			const warn = containerEl.createDiv({ cls: "at-notes-warning" });
			warn.createSpan({ text: "⚠️ " });
			warn.createSpan({
				text:
					"Natural Language Dates Redux also has autosuggest bound to \"@\". " +
					"Disable its \"Enable autosuggest\" option, or change the trigger below, " +
					"to avoid two dropdowns.",
			});
		}

		new Setting(containerEl).setName("General").setHeading();

		new Setting(containerEl)
			.setName("Trigger symbol")
			.setDesc("Character that opens the note suggester. Default: @")
			.addText((text) =>
				text
					.setValue(this.plugin.settings.trigger)
					.onChange(async (v) => {
						const trimmed = v.trim();
						this.plugin.settings.trigger = trimmed.length ? trimmed.slice(0, 3) : "@";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Default new-note folder")
			.setDesc(
				"Where a note is created when the query has no folder (e.g. \"@foobar\"). Empty = vault root.",
			)
			.addSearch((search) => {
				new FolderSuggest(this.app, search.inputEl);
				search
					.setPlaceholder("vault root")
					.setValue(this.plugin.settings.defaultNewNoteFolder)
					.onChange(async (v) => {
						this.plugin.settings.defaultNewNoteFolder = v.trim()
							? normalizePath(v.trim())
							: "";
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Create daily/weekly note if missing")
			.setDesc("When linking @today / @this week etc., create the periodic note if it does not exist.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.createPeriodicNotes).onChange(async (v) => {
					this.plugin.settings.createPeriodicNotes = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Use Iconic icons")
			.setDesc(
				"Show the Iconic plugin's folder and file icons (with colors) in the dropdown. No effect if Iconic isn't installed.",
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.useIconicIcons).onChange(async (v) => {
					this.plugin.settings.useIconicIcons = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Search subfolders")
			.setDesc("When a folder is scoped (\"@Projects/…\"), also match notes in its subfolders.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.recurseFolders).onChange(async (v) => {
					this.plugin.settings.recurseFolders = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Set title frontmatter on create")
			.setDesc(
				"After applying the template, set the new note's `title` property to its name (if the property exists).",
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.setTitleFrontmatter).onChange(async (v) => {
					this.plugin.settings.setTitleFrontmatter = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Minimum characters")
			.setDesc("Characters after the trigger before suggestions appear. 0 = show immediately.")
			.addSlider((s) =>
				s
					.setLimits(0, 5, 1)
					.setDynamicTooltip()
					.setValue(this.plugin.settings.minChars)
					.onChange(async (v) => {
						this.plugin.settings.minChars = v;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Directory templates")
			.setDesc(
				"Link a folder to a template note. New notes created via \"@<folder>/<name>\" use that template. " +
					"Subfolders inherit the closest matching ancestor.",
			)
			.setHeading();

		this.plugin.settings.directoryTemplates.forEach((mapping, index) => {
			const row = new Setting(containerEl).setClass("at-notes-mapping-row");

			row.addSearch((search) => {
				new FolderSuggest(this.app, search.inputEl);
				search
					.setPlaceholder("Folder (e.g. Projects)")
					.setValue(mapping.folder)
					.onChange(async (v) => {
						this.plugin.settings.directoryTemplates[index].folder = v.trim()
							? normalizePath(v.trim())
							: "";
						await this.plugin.saveSettings();
					});
				search.inputEl.addClass("at-notes-mapping-input");
			});

			row.addSearch((search) => {
				new TemplateFileSuggest(this.app, search.inputEl);
				search
					.setPlaceholder("Template note")
					.setValue(mapping.template)
					.onChange(async (v) => {
						this.plugin.settings.directoryTemplates[index].template = v.trim()
							? normalizePath(v.trim())
							: "";
						await this.plugin.saveSettings();
					});
				search.inputEl.addClass("at-notes-mapping-input");
			});

			row.addExtraButton((btn) =>
				btn
					.setIcon("trash")
					.setTooltip("Remove")
					.onClick(async () => {
						this.plugin.settings.directoryTemplates.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					}),
			);
		});

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText("Add directory template")
				.setCta()
				.onClick(async () => {
					this.plugin.settings.directoryTemplates.push({ folder: "", template: "" });
					await this.plugin.saveSettings();
					this.display();
				}),
		);
	}
}
