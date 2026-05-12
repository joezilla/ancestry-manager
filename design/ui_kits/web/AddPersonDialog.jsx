/* global React */
const { useState } = React;

function AddPersonDialog({ open, onClose, onSubmit, anchorPerson }) {
  const [given, setGiven] = useState("");
  const [surname, setSurname] = useState("");
  const [birth, setBirth] = useState("");
  const [place, setPlace] = useState("");
  const [relation, setRelation] = useState("child");
  const [living, setLiving] = useState(false);

  if (!open) return null;

  const submit = () => {
    if (!given.trim()) return;
    onSubmit?.({ given, surname, birth, place, relation, living });
    setGiven(""); setSurname(""); setBirth(""); setPlace(""); setRelation("child"); setLiving(false);
  };

  return (
    <div className="scrim" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <div className="dialog-title">Add person</div>
            <div className="dialog-sub">
              {anchorPerson ? <>Related to <b>{anchorPerson.given} {anchorPerson.surname}</b></> : "New person in this tree"}
            </div>
          </div>
          <IconButton icon="close" onClick={onClose}/>
        </div>

        <div className="dialog-body">
          <div className="relation-row">
            {[
              { id: "child",   label: "Child",   icon: "child_care" },
              { id: "spouse",  label: "Spouse",  icon: "favorite" },
              { id: "parent",  label: "Parent",  icon: "family_restroom" },
              { id: "sibling", label: "Sibling", icon: "groups" },
            ].map((r) => (
              <button
                key={r.id}
                className={"relation-btn" + (relation === r.id ? " is-active" : "")}
                onClick={() => setRelation(r.id)}
              >
                <span className="material-symbols-rounded">{r.icon}</span>
                {r.label}
              </button>
            ))}
          </div>

          <div className="field-grid">
            <TextField label="Given name" value={given} onChange={setGiven}/>
            <TextField label="Surname at birth" value={surname} onChange={setSurname}/>
            <TextField label="Birth date" value={birth} onChange={setBirth} hint="YYYY-MM-DD or c. 1900"/>
            <TextField label="Birth place" value={place} onChange={setPlace}/>
          </div>

          <div className="switch-row">
            <Switch checked={living} onChange={setLiving}/>
            <span>Living person — protect from public view</span>
          </div>
        </div>

        <div className="dialog-foot">
          <Button variant="text" onClick={onClose}>Cancel</Button>
          <Button variant="filled" icon="person_add" onClick={submit} disabled={!given.trim()}>
            Add to tree
          </Button>
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { AddPersonDialog });
