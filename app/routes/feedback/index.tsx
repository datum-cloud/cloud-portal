import { RoadmapBoard } from '@/features/feedback';
import { metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = () => metaObject('Roadmap');

export default function FeedbackRoadmapPage() {
  return <RoadmapBoard />;
}
