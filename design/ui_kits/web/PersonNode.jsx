/* global React */
const { useState } = React;

function PersonNode({ person, selected, focused, onClick, compact }) {
  return (
    <button
      className={
        "pn" +
        (selected ? " is-selected" : "") +
        (focused ? " is-focused" : "") +
        (compact ? " is-compact" : "")
      }
      onClick={() => onClick?.(person)}
    >
      <Avatar initials={person.initials} size={compact ? "sm" : "md"} tone={person.tone || "primary"}/>
      <div className="pn-body">
        <div className="pn-name">
          <span className="pn-given">{person.given}</span>{" "}
          <span className="pn-surname">{person.surname}</span>
        </div>
        <div className="pn-dates">
          {person.birth || "?"} – {person.death || (person.living ? "" : "?")}
          {person.living && <span className="pn-living">·living</span>}
        </div>
        {!compact && person.place && (
          <div className="pn-place">
            <span className="material-symbols-rounded">location_on</span>
            {person.place}
          </div>
        )}
      </div>
      {person.status && <span className={`pn-ribbon pn-ribbon-${person.status}`}/>}
    </button>
  );
}

Object.assign(window, { PersonNode });
