// Los valores los inyecta vite.config.ts al compilar.
declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string

/** Ejemplo: "v0.50.0 · a1b2c3d". */
export const VERSION = `v${__APP_VERSION__}${__APP_COMMIT__ ? ` · ${__APP_COMMIT__}` : ''}`
