/* tslint:disable */
/* eslint-disable */

export class Engine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * One video frame. Call `thumbnails` after the first frame only: they always show frame 0.
     */
    load_frame(rgba: Uint8Array | number[], width: number, height: number): void;
    /**
     * A failed load leaves nothing loaded, like the desktop app.
     */
    load_image(bytes: Uint8Array | number[]): void;
    /**
     * Returns true if the script's output changes with `t`. Script errors surface in `render`.
     */
    load_script(bytes: Uint8Array | number[]): boolean;
    load_text(bytes: Uint8Array | number[]): void;
    constructor();
    /**
     * [width, height] of the exported frame.
     */
    output_size(settings_json: string): Uint32Array;
    /**
     * RGBA pixels, `width * height * 4` bytes. `t` (seconds) only matters for scripts.
     */
    render(settings_json: string, t: number, width: number, height: number): Uint8Array;
    /**
     * Four 288x162 RGBA images back to back, in Green, White, Grey, Color order.
     */
    thumbnails(settings_json: string): Uint8Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_engine_free: (a: number, b: number) => void;
    readonly engine_load_frame: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly engine_load_image: (a: number, b: number, c: number) => [number, number];
    readonly engine_load_script: (a: number, b: number, c: number) => [number, number, number];
    readonly engine_load_text: (a: number, b: number, c: number) => [number, number];
    readonly engine_new: () => number;
    readonly engine_output_size: (a: number, b: number, c: number) => [number, number, number, number];
    readonly engine_render: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly engine_thumbnails: (a: number, b: number, c: number) => [number, number, number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
