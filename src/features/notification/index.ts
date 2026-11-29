/**
 * Notification scenarios. The registry imports this default export. Flagship first; its id is fixed.
 * Scenario files import only the allowed story modules.
 */
import type { CategoryModule } from '@/story/contracts';
import { eolBaseline } from './scenarios/eolBaseline';
import { proactiveAlert } from './scenarios/proactiveAlert';
import { remoteDiagnostics } from './scenarios/remoteDiagnostics';

const category: CategoryModule = { id: 'notification', scenarios: [remoteDiagnostics, eolBaseline, proactiveAlert] };
export default category;
