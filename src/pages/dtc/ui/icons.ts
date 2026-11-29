/** lucide icons used by the DTC library (render through Icon from @/ui/primitives). */
import { Cloud, CircleCheck, Cpu, ListChecks, MessageSquare, Wrench, Zap, type LucideIcon } from 'lucide-react';
import type { MomentKind } from '../sims/types';

export const MOMENT_ICON: Readonly<Record<MomentKind, LucideIcon>> = {
  fault: Zap,
  rule: ListChecks,
  action: Cpu,
  notice: MessageSquare,
  cloud: Cloud,
  service: Wrench,
  outcome: CircleCheck,
};
