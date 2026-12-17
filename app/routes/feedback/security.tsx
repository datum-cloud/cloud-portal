import { SecurityReports } from '@/features/feedback';
import { metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = () => metaObject('Security reports');

export default function SecurityReportsPage() {
  return <SecurityReports />;
}
