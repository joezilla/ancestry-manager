/* global React */
const { useState } = React;

function Header({ active = "tree", onNav }) {
  const items = [
    { id: "tree",      label: "My tree" },
    { id: "discover",  label: "Discover" },
    { id: "places",    label: "Places" },
    { id: "stories",   label: "Stories" },
    { id: "help",      label: "Help" },
  ];
  return (
    <header className="rl-header">
      <a className="rl-header-brand" href="#">
        <img src="../../assets/logo-mark.svg" alt="" width="32" height="32"/>
        <span className="rl-header-word">Rootline</span>
      </a>
      <nav className="rl-header-nav">
        {items.map((it) => (
          <a
            key={it.id}
            href="#"
            className={"rl-header-link" + (active === it.id ? " is-active" : "")}
            onClick={(e) => { e.preventDefault(); onNav?.(it.id); }}
          >{it.label}</a>
        ))}
      </nav>
      <div className="rl-header-actions">
        <button className="rl-header-ib" aria-label="Search">
          <span className="material-symbols-rounded">search</span>
        </button>
        <button className="rl-header-ib" aria-label="Notifications">
          <span className="material-symbols-rounded">notifications</span>
        </button>
        <span className="rl-header-divider"/>
        <span className="av av-sm av-amber">DK</span>
      </div>
    </header>
  );
}

function Footer() {
  const cols = [
    { title: "Product", links: ["Family tree", "Discover", "Places & migration", "Sources", "Mobile app"] },
    { title: "Resources", links: ["Help centre", "Beginner's guide", "Source library", "Release notes"] },
    { title: "Company", links: ["About", "Careers", "Press", "Contact"] },
    { title: "Legal", links: ["Privacy", "Terms", "Cookie preferences", "Data export"] },
  ];
  return (
    <footer className="rl-footer">
      <div className="rl-footer-inner">
        <div className="rl-footer-brand">
          <div className="rl-footer-lockup">
            <img src="../../assets/logo-mark.svg" alt="" width="28" height="28"/>
            <span className="rl-footer-word">Rootline</span>
          </div>
          <p className="rl-footer-tag">A family is a living archive. We help you tend it.</p>
        </div>
        {cols.map((c) => (
          <div key={c.title} className="rl-footer-col">
            <div className="rl-footer-h">{c.title}</div>
            <ul>
              {c.links.map((l) => <li key={l}><a href="#">{l}</a></li>)}
            </ul>
          </div>
        ))}
      </div>
      <div className="rl-footer-base">
        <span>© 2026 Rootline</span>
        <span className="rl-footer-meta">Made with care · ENG / EU · v0.1</span>
      </div>
    </footer>
  );
}

function PageLayout({ active, onNav, children, fullBleed }) {
  return (
    <div className="rl-page">
      <Header active={active} onNav={onNav}/>
      <main className={"rl-main" + (fullBleed ? " is-full-bleed" : "")}>
        {children}
      </main>
      <Footer/>
    </div>
  );
}

function PageHero({ kicker, title, lede, cta, secondary }) {
  return (
    <section className="rl-hero">
      {kicker && <div className="rl-hero-kicker">{kicker}</div>}
      <h1 className="rl-hero-title">{title}</h1>
      {lede && <p className="rl-hero-lede">{lede}</p>}
      {(cta || secondary) && (
        <div className="rl-hero-ctas">
          {cta && <button className="btn btn-filled"><span className="material-symbols-rounded">person_add</span>{cta}</button>}
          {secondary && <button className="btn btn-text">{secondary}</button>}
        </div>
      )}
    </section>
  );
}

function PageSection({ title, action, children, tone }) {
  return (
    <section className={"rl-section" + (tone ? ` rl-section-${tone}` : "")}>
      {(title || action) && (
        <div className="rl-section-head">
          {title && <h2 className="rl-section-title">{title}</h2>}
          {action && <div className="rl-section-action">{action}</div>}
        </div>
      )}
      <div className="rl-section-body">{children}</div>
    </section>
  );
}

Object.assign(window, { Header, Footer, PageLayout, PageHero, PageSection });
