// Peticiones con XMLHttpRequest, que permiten ver el progreso en vivo
// (requestUrl de Obsidian no lo ofrece).

// Se lanza si el navegador no dejó ni empezar la petición (por ejemplo, por CORS).
// En ese caso se usa el método de siempre, sin progreso en vivo.
export class XhrUnavailableError extends Error {
	constructor() {
		super("XMLHttpRequest no disponible para esta petición");
		this.name = "XhrUnavailableError";
	}
}

export interface XhrRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string | ArrayBuffer;
	responseType: "text" | "arraybuffer";
	onUploadProgress?: (loaded: number, total: number) => void;
	onDownloadProgress?: (loaded: number, total: number) => void;
	stallTimeoutMs?: number; // se cancela si no hay avance durante este tiempo
}

export interface XhrResponse {
	readonly status: number;
	readonly text: string;
	readonly json: unknown;
	readonly arrayBuffer: ArrayBuffer;
}

function buildResponse(xhr: XMLHttpRequest): XhrResponse {
	const raw = xhr.response as string | ArrayBuffer | null;
	const buffer = raw instanceof ArrayBuffer ? raw : new ArrayBuffer(0);
	return {
		status: xhr.status,
		get text(): string {
			return typeof raw === "string" ? raw : new TextDecoder().decode(buffer);
		},
		get json(): unknown {
			return JSON.parse(this.text);
		},
		arrayBuffer: buffer,
	};
}

export function xhrRequest(options: XhrRequest): Promise<XhrResponse> {
	return new Promise<XhrResponse>((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		const stallMs = options.stallTimeoutMs ?? 90_000;
		let settled = false;
		let sawProgress = false;
		let stallTimer: number | undefined;

		const settle = (action: () => void) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(stallTimer);
			action();
		};

		const armStallTimer = () => {
			window.clearTimeout(stallTimer);
			stallTimer = window.setTimeout(() => {
				settle(() => {
					xhr.abort();
					reject(
						new Error(
							`Sin avance durante ${Math.round(stallMs / 1000)} s; transferencia cancelada`
						)
					);
				});
			}, stallMs);
		};

		try {
			xhr.open(options.method, options.url, true);
			xhr.responseType = options.responseType;
			for (const [name, value] of Object.entries(options.headers)) {
				xhr.setRequestHeader(name, value);
			}
		} catch {
			reject(new XhrUnavailableError());
			return;
		}

		xhr.upload.onprogress = (event) => {
			sawProgress = true;
			armStallTimer();
			options.onUploadProgress?.(event.loaded, event.lengthComputable ? event.total : 0);
		};
		xhr.onprogress = (event) => {
			sawProgress = true;
			armStallTimer();
			options.onDownloadProgress?.(event.loaded, event.lengthComputable ? event.total : 0);
		};
		xhr.onload = () => settle(() => resolve(buildResponse(xhr)));
		xhr.onerror = () =>
			settle(() =>
				reject(
					sawProgress
						? new Error("Error de red durante la transferencia")
						: new XhrUnavailableError()
				)
			);
		xhr.onabort = () => settle(() => reject(new Error("Transferencia cancelada")));

		armStallTimer();
		xhr.send(options.body ?? null);
	});
}