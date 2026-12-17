import { BackButton } from '@/components/back-button';
import { PostDetail } from '@/features/feedback';
import { paths } from '@/utils/config/paths.config';
import { metaObject } from '@/utils/helpers/meta.helper';
import { useParams, type MetaFunction } from 'react-router';

export const meta: MetaFunction = () => metaObject('Roadmap');

export default function FeedbackPostPage() {
  const { postName } = useParams();
  return (
    <div className="flex flex-col gap-4">
      <BackButton to={paths.feedback.root}>All posts</BackButton>
      <PostDetail postName={postName ?? ''} />
    </div>
  );
}
