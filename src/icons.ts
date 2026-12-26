import icon0 from 'lucide/icons/arrow-down.svg?raw';
import icon1 from 'lucide/icons/arrow-down-to-line.svg?raw';
import icon2 from 'lucide/icons/arrow-left.svg?raw';
import icon3 from 'lucide/icons/arrow-right.svg?raw';
import icon4 from 'lucide/icons/book-open.svg?raw';
import icon5 from 'lucide/icons/check.svg?raw';
import icon6 from 'lucide/icons/chevron-down.svg?raw';
import icon7 from 'lucide/icons/chevron-left.svg?raw';
import icon8 from 'lucide/icons/chevron-right.svg?raw';
import icon9 from 'lucide/icons/circle-help.svg?raw';
import icon10 from 'lucide/icons/clipboard.svg?raw';
import icon11 from 'lucide/icons/file-music.svg?raw';
import icon12 from 'lucide/icons/file-text.svg?raw';
import icon13 from 'lucide/icons/info.svg?raw';
import icon14 from 'lucide/icons/layers.svg?raw';
import icon15 from 'lucide/icons/library.svg?raw';
import icon16 from 'lucide/icons/lock-keyhole.svg?raw';
import icon17 from 'lucide/icons/music.svg?raw';
import icon18 from 'lucide/icons/plus.svg?raw';
import icon19 from 'lucide/icons/scan-line.svg?raw';
import icon20 from 'lucide/icons/settings-2.svg?raw';
import icon21 from 'lucide/icons/shield-check.svg?raw';
import icon22 from 'lucide/icons/trash-2.svg?raw';
import icon23 from 'lucide/icons/upload.svg?raw';
import icon24 from 'lucide/icons/x.svg?raw';
import icon25 from 'lucide/icons/triangle-alert.svg?raw';
import icon26 from 'lucide/icons/pencil.svg?raw';
import icon27 from 'lucide/icons/eye.svg?raw';

const icons: Record<string, string> = {
  'arrow-down': icon0,
  'arrow-down-to-line': icon1,
  'arrow-left': icon2,
  'arrow-right': icon3,
  'book-open': icon4,
  'check': icon5,
  'chevron-down': icon6,
  'chevron-left': icon7,
  'chevron-right': icon8,
  'circle-help': icon9,
  'clipboard': icon10,
  'file-music': icon11,
  'file-text': icon12,
  'info': icon13,
  'layers': icon14,
  'library': icon15,
  'lock-keyhole': icon16,
  'music': icon17,
  'plus': icon18,
  'scan-line': icon19,
  'settings-2': icon20,
  'shield-check': icon21,
  'trash-2': icon22,
  'upload': icon23,
  'x': icon24,
  'triangle-alert': icon25,
  'pencil': icon26,
  'eye': icon27,
};

export function icon(name: string) {
  return (icons[name] ?? '').replace('<svg', '<svg aria-hidden="true" focusable="false"');
}
