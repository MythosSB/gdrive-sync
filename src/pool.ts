const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Ejecuta `worker` sobre cada elemento, con varios a la vez.
// - maxRunners: máximo absoluto de elementos simultáneos.
// - getLimit: límite actual (puede cambiar durante la ejecución, p. ej. si Drive pide ir más despacio).
export async function runPool<T>(
	items: T[],
	maxRunners: number,
	worker: (item: T) => Promise<void>,
	getLimit: () => number = () => maxRunners
): Promise<void> {
	let next = 0;
	let active = 0;
	let stopped = false;

	const runner = async () => {
		while (!stopped && next < items.length) {
			// Si ya hay tantos en marcha como permite el límite actual, esperamos un momento.
			if (active >= Math.max(1, getLimit())) {
				await sleep(50);
				continue;
			}
			const item = items[next++];
			if (item === undefined) continue;

			active++;
			try {
				await worker(item);
			} catch (error) {
				stopped = true; // un error grave (p. ej. sesión caducada) detiene a todos
				throw error;
			} finally {
				active--;
			}
		}
	};

	await Promise.all(
		Array.from({ length: Math.min(maxRunners, items.length) }, () => runner())
	);
}