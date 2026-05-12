/* global React */
const { useState } = React;

function Topbar({ onSearch, query }) {
  return (
    <header className="topbar">
      <div className="topbar-brand">
        <img src="../../assets/logo-mark.svg" alt="" width="28" height="28"/>
        <span className="topbar-word">Rootline</span>
        <span className="topbar-tree">· O'Sullivan family</span>
      </div>
      <div className="topbar-search">
        <span className="material-symbols-rounded">search</span>
        <input
          placeholder="Search 1,284 people, places, sources…"
          value={query || ""}
          onChange={(e) => onSearch?.(e.target.value)}
        />
        <kbd>⌘K</kbd>
      </div>
      <div className="topbar-actions">
        <IconButton icon="notifications" title="Notifications"/>
        <IconButton icon="share" title="Share"/>
        <Avatar initials="DK" size="sm" tone="amber"/>
      </div>
    </header>
  );
}

function Sidebar({ active, onChange }) {
  const items = [
    { id: "tree", icon: "park", label: "Family tree" },
    { id: "timeline", icon: "timeline", label: "Timeline" },
    { id: "places", icon: "map", label: "Places & migration" },
    { id: "sources", icon: "collections_bookmark", label: "Sources" },
    { id: "groups", icon: "groups", label: "Collaborators" },
  ];
  return (
    <aside className="sidebar">
      <nav className="side-nav">
        {items.map((it) => (
          <button
            key={it.id}
            className={"side-item" + (active === it.id ? " is-active" : "")}
            onClick={() => onChange?.(it.id)}
          >
            <span className="material-symbols-rounded">{it.icon}</span>
            <span>{it.label}</span>
          </button>
        ))}
      </nav>
      <div className="side-section">
        <div className="overline">Quick filters</div>
        <div className="side-chips">
          <Chip selected icon="check">Verified only</Chip>
          <Chip>Direct line</Chip>
          <Chip>Has photos</Chip>
        </div>
      </div>
      <div className="side-section side-foot">
        <div className="overline">Recent</div>
        <button className="side-recent">
          <Avatar initials="MO" size="sm" tone="amber"/>
          <div>
            <div className="side-recent-name">Margaret O'Sullivan</div>
            <div className="side-recent-meta">edited 4m ago</div>
          </div>
        </button>
        <button className="side-recent">
          <Avatar initials="JK" size="sm"/>
          <div>
            <div className="side-recent-name">James Kelleher</div>
            <div className="side-recent-meta">opened today</div>
          </div>
        </button>
      </div>
    </aside>
  );
}

Object.assign(window, { Topbar, Sidebar });
