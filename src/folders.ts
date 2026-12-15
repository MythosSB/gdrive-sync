// Calcula las carpetas que hay que crear en Drive para subir esos archivos,
// agrupadas por profundidad: primero las de nivel 1, luego las de nivel 2, etc.
// Incluye las carpetas intermedias ("A" y "A/B" para un archivo en "A/B/C").
export function foldersByDepth(filePaths: string[]): string[][] {
	const needed = new Set<string>();
	for (const path of filePaths) {
		const slash = path.lastIndexOf("/");
		if (slash === -1) continue; // está en la raíz: no hay carpeta que crear
		const parts = path
			.slice(0, slash)
			.split("/")
			.filter((part) => part !== "");
		for (let i = 1; i <= parts.length; i++) {
			needed.add(parts.slice(0, i).join("/"));
		}
	}

	const levels: string[][] = [];
	for (const dir of [...needed].sort()) {
		const depth = dir.split("/").length;
		const level = levels[depth - 1] ?? [];
		level.push(dir);
		levels[depth - 1] = level;
	}
	return levels.filter((level) => level.length > 0);
}