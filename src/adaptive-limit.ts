// Número de transferencias simultáneas que sube poco a poco mientras todo va bien
// y baja a la mitad cuando Drive pide ir más despacio.
export class AdaptiveLimit {
	private value: number;
	private streak = 0; // éxitos seguidos desde el último cambio
	private lastReduceAt = -Infinity;

	constructor(
		start: number,
		private max: number,
		private min = 1,
		private successesPerStep = 10,
		private cooldownMs = 3000,
		private now: () => number = () => Date.now()
	) {
		this.value = Math.max(min, Math.min(start, max));
	}

	get current(): number {
		return this.value;
	}

	onSuccess(): void {
		this.streak++;
		if (this.streak >= this.successesPerStep && this.value < this.max) {
			this.value++;
			this.streak = 0;
		}
	}

	// Devuelve true si realmente se redujo el límite.
	// Varias señales seguidas cuentan como una sola (por el tiempo de espera).
	onThrottle(): boolean {
		const time = this.now();
		if (time - this.lastReduceAt < this.cooldownMs) return false;
		this.lastReduceAt = time;

		const reduced = Math.max(this.min, Math.floor(this.value / 2));
		const changed = reduced < this.value;
		this.value = reduced;
		this.streak = 0;
		return changed;
	}
}