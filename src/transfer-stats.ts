export type Direction = "up" | "down";

interface Sample {
	time: number;
	bytes: number;
}

// Mide la velocidad de subida y de bajada usando los últimos segundos.
export class TransferMeter {
	private samples: Record<Direction, Sample[]> = { up: [], down: [] };
	private totals: Record<Direction, number> = { up: 0, down: 0 };
	private firstAt: Record<Direction, number | null> = { up: null, down: null };
	private startAt: number | null = null;
	private lastAt: number | null = null;

	constructor(
		private windowMs = 8000,
		private now: () => number = () => Date.now()
	) {}

	// Anota que se han transferido `bytes` más en esa dirección.
	add(direction: Direction, bytes: number): void {
		if (bytes <= 0) return;
		const time = this.now();
		this.totals[direction] += bytes;
		this.samples[direction].push({ time, bytes });
		if (this.firstAt[direction] === null) this.firstAt[direction] = time;
		if (this.startAt === null) this.startAt = time;
		this.lastAt = time;
		this.prune(direction, time);
	}

	// Bytes por segundo durante los últimos segundos.
	speed(direction: Direction): number {
		const time = this.now();
		this.prune(direction, time);
		const first = this.firstAt[direction];
		if (first === null) return 0;

		const sum = this.samples[direction].reduce((acc, sample) => acc + sample.bytes, 0);
		const seconds = Math.max(1000, Math.min(this.windowMs, time - first)) / 1000;
		return sum / seconds;
	}

	total(direction: Direction): number {
		return this.totals[direction];
	}

	// Tiempo transcurrido entre la primera y la última transferencia (ms).
	activeMs(): number {
		if (this.startAt === null || this.lastAt === null) return 0;
		return this.lastAt - this.startAt;
	}

	private prune(direction: Direction, time: number): void {
		const list = this.samples[direction];
		const limit = time - this.windowMs;
		while (list.length > 0) {
			const first = list[0];
			if (first === undefined || first.time >= limit) break;
			list.shift();
		}
	}
}