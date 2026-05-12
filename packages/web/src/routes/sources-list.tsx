import { SourcesListView } from '../features/source/SourcesListView';

/** Story 3.1 — thin re-export. Business logic lives in features/source/. */
export default function SourcesList() {
  return <SourcesListView />;
}
