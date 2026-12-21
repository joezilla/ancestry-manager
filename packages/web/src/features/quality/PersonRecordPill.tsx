import { useInRouterContext, useSearchParams } from 'react-router';
import { RagPill } from './RagDot';
import { usePersonQuality } from './use-person-quality';
import type { Rag } from '../../api/quality';

const scrollToCard = () =>
  window.setTimeout(() => document.getElementById('record-quality')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);

/** Epic 23 — the person header's red/amber/green "Record" light; opens the Overview card. */
export function PersonRecordPill({ personId }: { personId: string }) {
  const q = usePersonQuality(personId);
  const inRouter = useInRouterContext();
  const d = q.data?.data;
  if (!d) return null;
  return inRouter ? <RoutedPill rag={d.rag} score={d.score} /> : <RagPill rag={d.rag} score={d.score} label="Record" onClick={scrollToCard} testId="person-record-pill" />;
}

function RoutedPill({ rag, score }: { rag: Rag; score: number }) {
  const [params, setParams] = useSearchParams();
  const open = () => {
    if (params.get('tab')) {
      const next = new URLSearchParams(params);
      next.delete('tab');
      setParams(next);
    }
    scrollToCard();
  };
  return <RagPill rag={rag} score={score} label="Record" onClick={open} testId="person-record-pill" />;
}
