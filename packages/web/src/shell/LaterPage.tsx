import { LATER, SECTIONS, type SectionId } from './sections';

/** Placeholder for a section that isn't built yet (Timeline, Places, Collaborators). */
export function LaterPage({ section }: { section: SectionId }) {
  const later = LATER[section];
  const icon = SECTIONS.find((s) => s.id === section)?.icon ?? 'construction';
  if (!later) return null;
  return (
    <div className="sh-later">
      <div className="sh-later-c">
        <span className="material-symbols-rounded" aria-hidden="true">
          {icon}
        </span>
        <h1>{later.title}</h1>
        <p>{later.body}</p>
        <p className="sh-muted">Not built yet.</p>
      </div>
    </div>
  );
}
