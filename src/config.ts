import config from '../game.config.json' with { type: 'json' }

// Ajustes que se cambian en game.config.json, sin tocar el código. Se aplican al desplegar.

/** Niveles que se juegan gratis, sin art toy. */
export const FREE_LEVELS: number = config.freeLevels

/** Niveles extra que se juegan al dejar el correo tras pasar la demo (0 lo desactiva). */
export const EMAIL_LEVELS: number = config.emailLevels

/** Velocidad extra (%) por cada objeto robado en el intento actual del nivel; una captura la pierde. */
export const SPEED_BONUS_PERCENT: number = config.speedBonusPercent

if (!Number.isFinite(SPEED_BONUS_PERCENT) || SPEED_BONUS_PERCENT < 0) throw new Error('game.config.json: speedBonusPercent debe ser un número de 0 o más')
if (!Number.isInteger(EMAIL_LEVELS) || EMAIL_LEVELS < 0) throw new Error('game.config.json: emailLevels debe ser un entero de 0 o más')
if (!Number.isInteger(FREE_LEVELS) || FREE_LEVELS < 1) throw new Error('game.config.json: freeLevels debe ser un entero de 1 o más')
