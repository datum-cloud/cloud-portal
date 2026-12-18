import { PostList } from '@/features/feedback';
import { metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = () => metaObject('Requests');

export default function FeedbackRequestsPage() {
  return <PostList />;
}
