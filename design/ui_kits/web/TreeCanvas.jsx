/* global React */
const { useState, useMemo } = React;

function TreeCanvas({ people, edges, focusId, onSelect }) {
  // people: { id, given, surname, gen (0=focal, 1=parents, 2=gp), col, ...}
  // edges: [{ from, to, kind: 'parent' | 'spouse' }]
  const cols = 8;
  const rows = 4;
  const cellW = 200;
  const cellH = 100;
  const padX = 24;
  const padY = 32;
  const width  = cols * cellW + padX * 2;
  const height = rows * cellH + padY * 2;

  const positioned = useMemo(() => {
    return people.map((p) => ({
      ...p,
      x: padX + p.col * cellW,
      y: padY + p.row * cellH,
    }));
  }, [people]);

  const byId = useMemo(() => Object.fromEntries(positioned.map((p) => [p.id, p])), [positioned]);

  const paths = edges.map((e, i) => {
    const a = byId[e.from], b = byId[e.to];
    if (!a || !b) return null;
    const ax = a.x + cellW / 2 - 12;
    const ay = a.y + cellH / 2;
    const bx = b.x + cellW / 2 - 12;
    const by = b.y + cellH / 2;
    if (e.kind === "spouse") {
      return <path key={i} d={`M${ax} ${ay} H${bx}`} stroke="rgba(200,152,88,0.6)" strokeWidth="1.5" strokeDasharray="4 4" fill="none"/>;
    }
    const midY = (ay + by) / 2;
    return (
      <path
        key={i}
        d={`M${ax} ${ay} V${midY} H${bx} V${by}`}
        stroke="rgba(31,107,74,0.45)"
        strokeWidth="1.6"
        fill="none"
      />
    );
  });

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <div className="canvas-bread">
          <span className="material-symbols-rounded">park</span>
          O'Sullivan family · pedigree view
        </div>
        <div className="canvas-tools">
          <Chip selected icon="check">4 generations</Chip>
          <Chip>Show in‑laws</Chip>
          <IconButton icon="zoom_out" title="Zoom out"/>
          <IconButton icon="zoom_in" title="Zoom in"/>
          <IconButton icon="center_focus_strong" title="Center"/>
        </div>
      </div>
      <div className="canvas" style={{ width: "100%", overflow: "auto" }}>
        <div style={{ position: "relative", width, height, margin: "0 auto" }}>
          <svg
            width={width} height={height}
            style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
          >
            {paths}
          </svg>
          {positioned.map((p) => (
            <div
              key={p.id}
              style={{ position: "absolute", left: p.x, top: p.y, width: cellW - 24 }}
            >
              <PersonNode
                person={p}
                selected={p.id === focusId}
                focused={p.id === focusId}
                compact
                onClick={onSelect}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { TreeCanvas });
