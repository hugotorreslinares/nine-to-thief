import bell from 'lucide-static/icons/bell.svg?raw'
import dices from 'lucide-static/icons/dices.svg?raw'
import heart from 'lucide-static/icons/heart.svg?raw'
import lockOpen from 'lucide-static/icons/lock-open.svg?raw'
import mail from 'lucide-static/icons/mail.svg?raw'
import messageSquare from 'lucide-static/icons/message-square.svg?raw'
import packageIcon from 'lucide-static/icons/package.svg?raw'
import save from 'lucide-static/icons/save.svg?raw'
import search from 'lucide-static/icons/search.svg?raw'
import shoppingCart from 'lucide-static/icons/shopping-cart.svg?raw'
import swords from 'lucide-static/icons/swords.svg?raw'
import target from 'lucide-static/icons/target.svg?raw'
import trophy from 'lucide-static/icons/trophy.svg?raw'
import tv from 'lucide-static/icons/tv.svg?raw'
import userPlus from 'lucide-static/icons/user-plus.svg?raw'
import volume2 from 'lucide-static/icons/volume-2.svg?raw'
import volumeX from 'lucide-static/icons/volume-x.svg?raw'

const ICONS = {
  bell,
  dices,
  'user-plus': userPlus,
  heart,
  'lock-open': lockOpen,
  mail,
  'message-square': messageSquare,
  package: packageIcon,
  save,
  search,
  'shopping-cart': shoppingCart,
  swords,
  target,
  trophy,
  tv,
  'volume-2': volume2,
  'volume-x': volumeX,
} as const

export type IconName = keyof typeof ICONS

/** Icono lucide en línea: 1.5 de trazo, hereda tamaño y color del texto. */
export const icon = (name: IconName): string =>
  ICONS[name]
    .replace(/<!--.*?-->\s*/s, '')
    .replace(/<svg[^>]*>/s, '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="mr-2 inline-block size-[1.1em] align-[-0.15em]" aria-hidden="true">')
