/** One icon per category (lucide, through the primitives Icon). */
import { BellRing, Boxes, CloudDownload, Network, ShieldCheck, Stethoscope, type LucideIcon } from 'lucide-react';
import type { CategoryId } from '@/story/contracts';
import { Icon } from '@/ui/primitives/Icon';

export const CATEGORY_ICON: Readonly<Record<CategoryId, LucideIcon>> = {
  rca: Stethoscope,
  ecosystem: Network,
  'digital-twin': Boxes,
  security: ShieldCheck,
  ota: CloudDownload,
  notification: BellRing,
};

export function CategoryIcon({ id, size = 16, className }: { id: CategoryId; size?: 16 | 20; className?: string }) {
  return <Icon icon={CATEGORY_ICON[id]} size={size} className={className} />;
}
