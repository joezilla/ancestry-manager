import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { IssuesResponse, PersonQuality, QualitySummary, RepoStats } from '../../api/quality';

vi.mock('../tree/use-tree-data', () => ({ useHomePerson: () => ({ homeId: 'P-HOME', isLoading: false }) }));
vi.mock('../../api/quality', () => ({
  getQualitySummary: vi.fn(),
  getQualityIssues: vi.fn(),
  getQualityPeople: vi.fn(),
  getRepoStats: vi.fn(),
  getPersonQuality: vi.fn(),
  createTodosFromIssues: vi.fn(() => Promise.resolve({ data: { created: [{ person_id: 'P-1', todo_id: 'TD-1' }], skipped: [] }, request_id: 'x' })),
}));

import * as api from '../../api/quality';
import { QualityPage } from './QualityPage';
import { PersonQualityCard } from './PersonQualityCard';
import { StatsSection } from './StatsSection';

const summary: QualitySummary = {
  computed_at: new Date().toISOString(),
  home: { id: 'P-HOME', name: 'Walsh, Patrick' },
  score: 60,
  rag: 'amber',
  areas: {
    missing: { score: 76, people: 10, issues: 20, label: 'Missing data' },
    inconsistent: { score: 99, people: 1, issues: 1, label: 'Inconsistencies' },
    evidence: { score: 70, people: 12, issues: 30, label: 'Evidence gaps' },
    duplicates: { score: 100, people: 0, issues: 0, label: 'Duplicates' },
  },
  rag_counts: { green: 5, amber: 10, red: 3 },
  people_total: 18,
  checks: [
    { id: 'unsourced-fact', area: 'evidence', title: 'Fact without a source', hint: 'Cite it.', tab: 'facts', people: 12, issues: 30, by_lineage: { ancestor: 4, close: 3, other: 5 }, impact: 14.9 },
    { id: 'no-birth', area: 'missing', title: 'No birth record', hint: 'Find one.', tab: 'facts', people: 3, issues: 3, by_lineage: { ancestor: 1, close: 1, other: 1 }, impact: 6.1 },
  ],
  duplicate_pairs: 0,
};
const issues: IssuesResponse = {
  check: { id: 'no-birth', area: 'missing', title: 'No birth record', hint: 'Find one.', tab: 'facts', area_label: 'Missing data' },
  total: 2,
  rows: [
    { person_id: 'P-1', name: 'Walsh, Mary', birth_year: null, lineage: 'ancestor', generation: 2, score: 40, rag: 'red', issues: [{ detail: 'No birth or baptism recorded', refs: [] }], has_open_todo: false, open_todos: 0 },
    { person_id: 'P-2', name: 'Walsh, John', birth_year: null, lineage: 'other', score: 50, rag: 'red', issues: [{ detail: 'No birth or baptism recorded', refs: [] }], has_open_todo: true, open_todos: 1 },
  ],
};

function Loc() {
  const l = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="loc">{l.pathname + l.search}</div>
      <button type="button" onClick={() => navigate(-1)}>test-back</button>
    </>
  );
}
function renderAt(url: string, ui = <QualityPage />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="*" element={<>{ui}<Loc /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QualityPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.getQualitySummary as ReturnType<typeof vi.fn>).mockResolvedValue({ data: summary, request_id: 'x' });
    (api.getQualityIssues as ReturnType<typeof vi.fn>).mockResolvedValue({ data: issues, request_id: 'x' });
  });

  it('shows the tree score, the red/amber/green split, areas and checks by impact', async () => {
    renderAt('/quality');
    const score = await screen.findByTestId('tree-score');
    expect(score).toHaveTextContent('60');
    expect(score).toHaveAttribute('data-rag', 'amber');
    expect(screen.getByTestId('rag-count-red')).toHaveTextContent('3 weak');
    expect(screen.getByTestId('area-evidence')).toHaveTextContent('−30points');
    const list = screen.getByTestId('check-list');
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['check-unsourced-fact', 'check-no-birth']);
    expect(screen.getByTestId('check-unsourced-fact')).toHaveTextContent('−14.9 points');
    expect(api.getQualitySummary).toHaveBeenCalledWith('P-HOME', expect.anything());
  });

  it('an area card filters the checks', async () => {
    renderAt('/quality');
    fireEvent.click(await screen.findByTestId('area-missing'));
    expect(screen.queryByTestId('check-unsourced-fact')).toBeNull();
    expect(screen.getByTestId('check-no-birth')).toBeInTheDocument();
    expect(screen.getByTestId('loc')).toHaveTextContent('area=missing');
  });

  // Rootline 2.0, Story 32.3 (docs/ui/ui-rules.md §2.3–2.4): filters replace, views push.
  it('Back after switching view returns to the filtered checks, not past them', async () => {
    (api.getQualityPeople as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { total: 0, rows: [] }, request_id: 'x' });
    renderAt('/quality');
    fireEvent.click(await screen.findByTestId('area-missing')); // a filter: replaces /quality
    fireEvent.click(await screen.findByTestId('rag-count-red')); // the People view: pushes
    await screen.findByTestId('people-scores');
    fireEvent.click(screen.getByText('test-back'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent(/^\/quality\?area=missing$/));
  });

  it('drill-down: people with deep links; selected rows become to-dos', async () => {
    renderAt('/quality');
    fireEvent.click(await screen.findByTestId('check-no-birth'));
    const row = await screen.findByTestId('issue-row-P-1');
    expect(within(row).getByRole('link', { name: 'Walsh, Mary' })).toHaveAttribute('href', '/people/P-1?tab=facts');
    expect(row).toHaveTextContent('Grandparent');
    expect(screen.getByTestId('issue-row-P-2')).toHaveTextContent('To-do open');
    expect(within(screen.getByTestId('issue-row-P-2')).getByRole('checkbox')).toBeDisabled();
    fireEvent.click(within(row).getByRole('checkbox'));
    fireEvent.click(screen.getByTestId('issue-make-todos'));
    await waitFor(() => expect(api.createTodosFromIssues).toHaveBeenCalledWith({ check: 'no-birth', person_ids: ['P-1'], home: 'P-HOME' }));
    expect(await screen.findByText('1 to-do created.')).toBeInTheDocument();
  });

  it('the red count opens the People view filtered to red', async () => {
    (api.getQualityPeople as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { total: 0, rows: [] }, request_id: 'x' });
    renderAt('/quality');
    fireEvent.click(await screen.findByTestId('rag-count-red'));
    await screen.findByTestId('people-scores');
    expect(api.getQualityPeople).toHaveBeenCalledWith(expect.objectContaining({ rag: ['red'], home: 'P-HOME' }), expect.anything());
  });
});

describe('PersonQualityCard', () => {
  it('shows the light, areas and each problem with Show and Make to-do', async () => {
    const pq: PersonQuality = {
      id: 'P-1',
      name: 'Walsh, Mary',
      score: 55,
      rag: 'red',
      lineage: 'ancestor',
      generation: 3,
      areas: { missing: 60, inconsistent: 100, evidence: 70, duplicates: 100 },
      issues: [
        { check: 'no-birth', title: 'No birth record', area: 'missing', tab: 'facts', hint: '', detail: 'No birth or baptism recorded', refs: [] },
        { check: 'unsourced-fact', title: 'Fact without a source', area: 'evidence', tab: 'facts', hint: '', detail: 'Death (1900) has no source', refs: [] },
      ],
      rank: 4,
      of: 18,
      open_todos: 1,
      open_todo_checks: ['unsourced-fact'],
    };
    (api.getPersonQuality as ReturnType<typeof vi.fn>).mockResolvedValue({ data: pq, request_id: 'x' });
    const jump = vi.fn();
    renderAt('/people/P-1', <PersonQualityCard personId="P-1" onJumpToTab={jump} />);
    const card = await screen.findByTestId('person-quality-card');
    expect(card).toHaveTextContent('Weak');
    expect(card).toHaveTextContent('Ancestor · gen 3 · ranked 4 of 18, weakest first');
    const noBirth = screen.getByTestId('person-issue-no-birth');
    fireEvent.click(within(noBirth).getByRole('button', { name: 'Show' }));
    expect(jump).toHaveBeenCalledWith('facts');
    expect(screen.getByTestId('person-issue-unsourced-fact')).toHaveTextContent('To-do open');
    fireEvent.click(within(noBirth).getByRole('button', { name: 'Make to-do' }));
    await waitFor(() => expect(api.createTodosFromIssues).toHaveBeenCalledWith(expect.objectContaining({ check: 'no-birth', person_ids: ['P-1'] })));
  });
});

describe('StatsSection', () => {
  it('renders contents, pedigree completeness, activity and storage', async () => {
    const stats: RepoStats = {
      computed_at: new Date().toISOString(),
      contents: {
        people: 2121, sources: 2012, places: 300, artifacts: 0, events: 0, attachments: 900, facts: 6934, relations: 7030, evidence: 2500, todos_open: 40, todos_closed: 3,
        coverage: {
          vital_facts_sourced: { n: 1067, of: 4282, pct: 24.9 },
          people_with_photo: { n: 190, of: 2121, pct: 9 },
          places_linked: { n: 3139, of: 3791, pct: 82.8 },
          sources_with_scans: { n: 1500, of: 2012, pct: 74.6 },
        },
      },
      shape: {
        home: { id: 'P-HOME', name: 'Walsh, Patrick' },
        generations: [{ generation: 1, known: 2, possible: 2 }, { generation: 2, known: 3, possible: 4 }],
        deepest_generation: 18,
        earliest_ancestor: { id: 'P-9', name: 'Seidel, Hans', year: 1410 },
        birth_years: { min: 1250, max: 2011 },
        top_surnames: [{ name: 'Walsh', people: 80 }],
        top_places: [{ name: 'Danzig', people: 70 }],
        by_century: [{ century: 18, people: 577 }, { century: 19, people: 622 }],
        ancestors_known: 323,
      },
      activity: {
        weeks: [{ week: '2026-12-14', you: 3, agents: 10 }],
        by_author: [{ author: 'you', commits: 1770 }],
        by_operation: [{ operation: 'to-dos', commits: 4590 }],
        recent: [{ date: new Date().toISOString(), subject: 'approve(x): y', author: 'you' }],
        total_commits: 8184,
        commits_last_year: 6365,
        first_commit: '2026-05-11T00:00:00Z',
      },
      storage: {
        total_bytes: 2_500_000_000, files: 9000,
        by_area: [{ area: 'attachments', bytes: 2_400_000_000, files: 3000 }],
        attachments_by_kind: [{ kind: 'images', bytes: 2_000_000_000, files: 2500 }, { kind: 'documents', bytes: 400_000_000, files: 500 }, { kind: 'other', bytes: 0, files: 0 }],
        largest: [{ path: 'attachments/img/a.jpg', bytes: 30_000_000 }],
        git_bytes: 1_800_000_000,
      },
    };
    (api.getRepoStats as ReturnType<typeof vi.fn>).mockResolvedValue({ data: stats, request_id: 'x' });
    renderAt('/quality?view=stats', <StatsSection homeId="P-HOME" />);
    const s = await screen.findByTestId('stats-section');
    expect(s).toHaveTextContent('2,121');
    expect(s).toHaveTextContent('24.9%');
    expect(screen.getByTestId('pedigree-completeness')).toHaveTextContent('Grandparents');
    expect(screen.getByTestId('pedigree-completeness')).toHaveTextContent('3 / 4');
    expect(s).toHaveTextContent('1410');
    expect(s).toHaveTextContent('2.3 GB');
    expect(screen.getByTestId('activity-chart').children).toHaveLength(1);
  });
});
