import { MyFeedback } from '@/features/feedback';
import { metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = () => metaObject('Your feedback');

export default function MyFeedbackPage() {
  return <MyFeedback />;
}
