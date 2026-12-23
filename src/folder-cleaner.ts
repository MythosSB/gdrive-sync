import { App, TFolder } from "obsidian";
import { AuthExpiredError } from "./auth";
import { FOLDER_MIME } from "./drive";
import type { DriveClient } from "./drive";
import { findPrunableFolders, TreeItem } from "./folder-prune";
import type { SyncProgress } from "./progress";

function parentDir(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? "" : path.slice(0, slash);
}

// Limpia las carpetas que se quedan vacías al borrar archivos, en la bóveda y en Drive.
export class FolderCleaner {
	constructor(private app: App, private drive: DriveClient) {}

	// Después de borrar aquí archivos que ya no están en Drive, quita las carpetas que
	// hayan quedado vacías de verdad en el disco (sin archivos, ni siquiera ocultos).
	async pruneLocal(deletedPaths: string[]): Promise<number> {
		const dirs = new Set<string>();
		for (const path of deletedPaths) {
			let dir = parentDir(path);
			while (dir) {
				dirs.add(dir);
				dir = parentDir(dir);
			}
		}

		// De las más profundas a las más superficiales, para vaciar "hacia arriba".
		const ordered = [...dirs].sort((a, b) => b.split("/").length - a.split("/").length);

		let removed = 0;
		for (const dir of ordered) {
			const folder = this.app.vault.getAbstractFileByPath(dir);
			if (!(folder instanceof TFolder)) continue;

			const listing = await this.app.vault.adapter.list(dir);
			if (listing.files.length > 0 || listing.folders.length > 0) continue;

			await this.app.fileManager.trashFile(folder);
			removed++;
		}
		return removed;
	}

	// Manda a la papelera de Drive las carpetas que ya no existen en la bóveda y están
	// vacías (sin ningún archivo dentro). Devuelve cuántas quitó.
	async pruneRemote(rootId: string, progress?: SyncProgress): Promise<number> {
		const items = await this.drive.listAll();
		const tree: TreeItem[] = items.map((item) => ({
			id: item.id,
			name: item.name,
			isFolder: item.mimeType === FOLDER_MIME,
			parentId: item.parents?.[0],
		}));

		const prunable = findPrunableFolders(
			tree,
			rootId,
			(path) => this.app.vault.getAbstractFileByPath(path) !== null
		);
		if (prunable.length === 0) return 0;

		progress?.phase("Limpiando carpetas vacías en Drive", prunable.length);
		let removed = 0;
		for (const folder of prunable) {
			progress?.begin(folder.path, { kind: "folder" });
			try {
				await this.drive.trashFile(folder.id);
				removed++;
			} catch (error) {
				if (error instanceof AuthExpiredError) throw error;
				console.error(`GDrive Sync: no se pudo limpiar la carpeta ${folder.path}`, error);
			} finally {
				progress?.advance(folder.path);
			}
		}

		// Las carpetas recordadas ya no son de fiar (algunas están en la papelera).
		this.drive.clearFolderCache();
		return removed;
	}
}