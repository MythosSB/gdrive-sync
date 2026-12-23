// Decide qué carpetas de Drive hay que limpiar: las que ya no existen en la bóveda
// y no tienen NINGÚN archivo dentro. Es una función pura (no toca nada), fácil de probar.

export interface TreeItem {
	id: string;
	name: string;
	isFolder: boolean;
	parentId?: string;
}

export interface PrunableFolder {
	id: string;
	path: string; // ruta dentro de la carpeta raíz de la bóveda
}

export function findPrunableFolders(
	items: TreeItem[],
	rootId: string,
	existsLocally: (path: string) => boolean
): PrunableFolder[] {
	const byId = new Map(items.map((item) => [item.id, item]));

	// Ruta de cada elemento dentro de la carpeta raíz (null si no está dentro de ella).
	const pathCache = new Map<string, string | null>();
	const pathOf = (id: string): string | null => {
		if (pathCache.has(id)) return pathCache.get(id) ?? null;

		const parts: string[] = [];
		let current = byId.get(id);
		let inside = false;
		for (let depth = 0; current && depth < 100; depth++) {
			parts.unshift(current.name);
			if (current.parentId === rootId) {
				inside = true;
				break;
			}
			current = current.parentId ? byId.get(current.parentId) : undefined;
		}
		const path = inside ? parts.join("/") : null;
		pathCache.set(id, path);
		return path;
	};

	// Carpetas que contienen algún archivo, a cualquier profundidad.
	// Cualquier elemento que no sea carpeta cuenta como archivo (también los que el
	// plugin no sincroniza, como documentos de Google o archivos demasiado grandes).
	const hasFile = new Set<string>();
	for (const item of items) {
		if (item.isFolder || pathOf(item.id) === null) continue;

		let parentId = item.parentId;
		for (let depth = 0; parentId && parentId !== rootId && depth < 100; depth++) {
			hasFile.add(parentId);
			parentId = byId.get(parentId)?.parentId;
		}
	}

	// Candidatas: carpetas sin archivos que ya no existen en la bóveda.
	const candidates = new Map<string, PrunableFolder>();
	for (const item of items) {
		if (!item.isFolder) continue;
		const path = pathOf(item.id);
		if (path === null || hasFile.has(item.id) || existsLocally(path)) continue;
		candidates.set(item.id, { id: item.id, path });
	}

	// Solo las de más arriba: al mandar una carpeta vacía a la papelera, se van con ella
	// sus subcarpetas vacías.
	return [...candidates.values()]
		.filter((folder) => {
			const parentId = byId.get(folder.id)?.parentId;
			return !parentId || !candidates.has(parentId);
		})
		.sort((a, b) => a.path.localeCompare(b.path));
}