import { Notice } from "obsidian";
import { formatBytes, formatDuration, formatSpeed } from "./format";
import type { SyncTrigger } from "./sync-runner";
import { Direction, TransferMeter } from "./transfer-stats";

const MIN_RENDER_GAP_MS = 120; // no redibujar más de ~8 veces por segundo
const AUTO_MIN_TOTAL = 5; // en automático, solo mostramos el aviso si hay bastante trabajo
const DETAIL_MAX_CHARS = 56;
const MAX_ACTIVE_LINES = 4; // cuántos elementos "en curso" se muestran a la vez
const TICK_MS = 1000; // el aviso se refresca cada segundo aunque no haya novedades

interface ActiveItem {
	kind: "file" | "folder";
	direction: Direction;
	size: number; // bytes (0 = desconocido)
	loaded: number; // bytes transferidos hasta ahora
	startedAt: number;
}

export interface BeginInfo {
	kind: "file" | "folder";
	size?: number;
	direction?: Direction;
}

function shorten(text: string): string {
	return text.length > DETAIL_MAX_CHARS ? "…" + text.slice(-DETAIL_MAX_CHARS) : text;
}

// Muestra el avance de la sincronización: un aviso con barra de progreso, velocidad de
// subida y de bajada, y los archivos y carpetas que se están copiando ahora mismo
// (también en el móvil), más el texto de la barra de estado (escritorio).
export class SyncProgress {
	private notice: Notice | null = null;
	private titleEl: HTMLElement | null = null;
	private barEl: HTMLProgressElement | null = null;
	private statsEl: HTMLElement | null = null;
	private detailEl: HTMLElement | null = null;
	private ticker: number | null = null;

	private label = "";
	private total = 0;
	private done = 0;
	private bytesTotal = 0;
	private bytesDone = 0;
	private lastDone = ""; // último elemento terminado
	private active = new Map<string, ActiveItem>();
	private lastRender = 0;
	private phaseStartedAt = Date.now();
	private meter = new TransferMeter();

	constructor(
		private enabled: boolean, // ajuste "Show progress"
		private trigger: SyncTrigger,
		private onStatus: (text: string) => void
	) {}

	// Empieza una fase. total = 0 significa "no sabemos cuánto" (barra indeterminada).
	// bytesTotal > 0 hace que la barra avance por tamaño y no por número de archivos.
	phase(label: string, total: number, bytesTotal = 0): void {
		this.label = label;
		this.total = total;
		this.done = 0;
		this.bytesTotal = bytesTotal;
		this.bytesDone = 0;
		this.lastDone = "";
		this.active.clear();
		this.phaseStartedAt = Date.now();
		this.render(true);
	}

	// Un elemento empieza a copiarse (así se ve qué hay "en curso").
	begin(key: string, info: BeginInfo): void {
		this.active.set(key, {
			kind: info.kind,
			direction: info.direction ?? "up",
			size: info.size ?? 0,
			loaded: 0,
			startedAt: Date.now(),
		});
		this.render(true);
	}

	// Avance real de un archivo grande (bytes transferidos hasta ahora).
	report(key: string, loaded: number): void {
		const item = this.active.get(key);
		if (!item) return;

		const clamped = item.size > 0 ? Math.min(loaded, item.size) : loaded;
		const delta = clamped - item.loaded;
		if (delta > 0) {
			item.loaded = clamped;
			this.bytesDone += delta;
			this.meter.add(item.direction, delta);
		}
		this.render(false);
	}

	// Un elemento terminado. Con ok = false (falló) se cuenta para la barra, pero no
	// como transferencia real, para no inflar las velocidades.
	advance(key = "", ok = true): void {
		const item = this.active.get(key);
		if (item && item.kind === "file") {
			const rest = item.size - item.loaded;
			if (rest > 0) {
				this.bytesDone += rest;
				if (ok) this.meter.add(item.direction, rest);
			}
		}
		this.active.delete(key);
		this.done++;
		this.lastDone = key;
		this.render(false);
	}

	// Resumen de lo transferido en toda la sincronización (vacío si no hubo transferencias).
	summary(): string {
		const up = this.meter.total("up");
		const down = this.meter.total("down");
		if (up + down === 0) return "";

		const seconds = Math.max(1, this.meter.activeMs() / 1000);
		const parts: string[] = [];
		if (up > 0) parts.push(`↑ ${formatBytes(up)} (media ${formatSpeed(up / seconds)})`);
		if (down > 0) parts.push(`↓ ${formatBytes(down)} (media ${formatSpeed(down / seconds)})`);
		return `${parts.join(" · ")} en ${formatDuration(seconds)}`;
	}

	// Cierra el aviso de progreso.
	finish(): void {
		if (this.ticker !== null) window.clearInterval(this.ticker);
		this.ticker = null;
		this.notice?.hide();
		this.notice = null;
		this.titleEl = this.barEl = this.statsEl = this.detailEl = null;
	}

	private render(force: boolean): void {
		const now = Date.now();
		const last = this.done >= this.total && this.total > 0;
		if (!force && !last && now - this.lastRender < MIN_RENDER_GAP_MS) return;
		this.lastRender = now;

		// Barra de estado (solo escritorio)
		this.onStatus(this.statusText());

		if (!this.shouldShowNotice()) return;
		this.ensureNotice();

		this.titleEl?.setText(
			this.total > 0 ? `${this.label} · ${this.done}/${this.total}` : `${this.label}...`
		);
		if (this.barEl) {
			if (this.bytesTotal > 0) {
				this.barEl.max = this.bytesTotal;
				this.barEl.value = Math.min(this.bytesDone, this.bytesTotal);
			} else if (this.total > 0) {
				this.barEl.max = this.total;
				this.barEl.value = this.done;
			} else {
				this.barEl.removeAttribute("value"); // barra indeterminada
			}
		}
		this.statsEl?.setText(this.statsText());
		this.detailEl?.setText(this.detailText());
	}

	private statusText(): string {
		if (this.total <= 0) return `${this.label}...`;

		const percent = Math.round((this.done / this.total) * 100);
		const up = this.meter.speed("up");
		const down = this.meter.speed("down");
		let text = `${this.label} ${this.done}/${this.total} (${percent}%)`;
		if (up > 0) text += ` · ↑ ${formatSpeed(up)}`;
		if (down > 0) text += ` · ↓ ${formatSpeed(down)}`;
		return text;
	}

	// Tamaño transferido, velocidades y tiempo restante.
	private statsText(): string {
		const up = this.meter.speed("up");
		const down = this.meter.speed("down");
		const lines: string[] = [];

		if (this.bytesTotal > 0) {
			const percent = Math.min(100, Math.round((this.bytesDone / this.bytesTotal) * 100));
			const done = Math.min(this.bytesDone, this.bytesTotal);
			lines.push(`${formatBytes(done)} de ${formatBytes(this.bytesTotal)} (${percent}%)`);
		}
		if (this.bytesTotal > 0 || up > 0 || down > 0) {
			lines.push(`↑ ${formatSpeed(up)}   ↓ ${formatSpeed(down)}`);
		}

		// Con muchos archivos pequeños, "elementos por segundo" dice más que los KB/s.
		const phaseSeconds = (Date.now() - this.phaseStartedAt) / 1000;
		if (this.done > 0 && phaseSeconds >= 2) {
			lines.push(`${(this.done / phaseSeconds).toFixed(1)} elementos/s`);
		}

		const rate = Math.max(up, down);
		const remaining = this.bytesTotal - this.bytesDone;
		if (this.bytesTotal > 0 && remaining > 0 && rate > 0) {
			lines.push(`Quedan ~${formatDuration(remaining / rate)}`);
		}
		return lines.join("\n");
	}

	// Hasta 4 elementos en curso; si no hay ninguno, el último terminado.
	private detailText(): string {
		if (this.active.size === 0) return shorten(this.lastDone);

		const now = Date.now();
		const entries = [...this.active.entries()].slice(-MAX_ACTIVE_LINES);
		const lines = entries.map(([key, item]) => {
			if (item.kind === "folder") return `Carpeta: ${shorten(key)}`;

			const arrow = item.direction === "up" ? "↑" : "↓";
			const name = shorten(key);
			if (item.size > 0 && item.loaded > 0) {
				const percent = Math.min(100, Math.round((item.loaded / item.size) * 100));
				return `${arrow} ${name} — ${percent}% de ${formatBytes(item.size)}`;
			}
			const seconds = Math.round((now - item.startedAt) / 1000);
			const size = item.size > 0 ? `${formatBytes(item.size)} · ` : "";
			return `${arrow} ${name} — ${size}${seconds} s`;
		});

		const extra = this.active.size - entries.length;
		return extra > 0 ? `${lines.join("\n")}\n(+${extra} más)` : lines.join("\n");
	}

	private shouldShowNotice(): boolean {
		if (!this.enabled) return false;
		return this.trigger === "manual" || this.total >= AUTO_MIN_TOTAL;
	}

	private ensureNotice(): void {
		if (this.notice) return;

		// Se construye con un fragmento para no depender de APIs recientes de Obsidian.
		const fragment = createFragment();
		const box = fragment.createDiv({ cls: "gdrive-sync-progress" });
		this.titleEl = box.createDiv({ cls: "gdrive-sync-progress-title" });
		this.barEl = box.createEl("progress");
		this.statsEl = box.createDiv({ cls: "gdrive-sync-progress-stats" });
		this.detailEl = box.createDiv({ cls: "gdrive-sync-progress-detail" });

		this.notice = new Notice(fragment, 0); // 0 = se queda hasta que lo cerremos
		this.ticker = window.setInterval(() => this.render(true), TICK_MS);
	}
}