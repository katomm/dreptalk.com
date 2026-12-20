// Maps each demo id (see src/lib/help/demos.ts) to its component.
import type { DemoId } from '@/lib/help/demos.js';
import BadgeTiers from './BadgeTiers.astro';
import IdChip from './IdChip.astro';
import MultisigSteps from './MultisigSteps.astro';
import ParamChip from './ParamChip.astro';
import ReportCard from './ReportCard.astro';
import StatusLifecycle from './StatusLifecycle.astro';

export const DEMOS: Record<DemoId, typeof StatusLifecycle> = {
  'status-lifecycle': StatusLifecycle,
  'badge-tiers': BadgeTiers,
  'report-card': ReportCard,
  'id-chip': IdChip,
  'param-chip': ParamChip,
  'multisig-steps': MultisigSteps,
};
