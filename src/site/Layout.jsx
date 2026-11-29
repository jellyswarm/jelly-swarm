import React, { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { reveal } from "../motion.js";
import { Words } from "./Words.jsx";
import LangToggle from "../LangToggle.jsx";

export const media = (name) => `/media/${name}`;
export const JELLYSWARM_TOKEN_CA = "0xc7d44017bb55bc5cb7f73de68fac781244a4439c";
const DEXSCREENER_URL = "https://dexscreener.com/elysium/0xc00fc48308d843cc58cf8294739a0a40dbfd3bd8485d0a9ad06a9a53c521f45c";

export function ContractAddress() {
  const [copyLabel, setCopyLabel] = useState("Copy address");
  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(JELLYSWARM_TOKEN_CA);
      setCopyLabel("Copied");
      window.setTimeout(() => setCopyLabel("Copy address"), 1800);
    } catch {
      setCopyLabel("Copy unavailable");
      window.setTimeout(() => setCopyLabel("Copy address"), 1800);
    }
  };

  return (
    <div className="contract-address" >
      <span className="contract-address-label">JellySwarm token · CA</span>
      <code translate="no">{JELLYSWARM_TOKEN_CA}</code>
      <div className="contract-address-actions">
        <a className="button contract-button" href={DEXSCREENER_URL} target="_blank" rel="noreferrer">
          Open in Dexscreener <span aria-hidden="true">↗</span>
        </a>
        <button className="button contract-button" type="button" onClick={copyAddress}>
          {copyLabel}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">{copyLabel === "Copied" ? "Contract address copied" : ""}</span>
    </div>
  );
}

const NAV = [
  ["/swarm", "The swarm"],
  ["/how-it-works", "How it works"],
  ["/roadmap", "Roadmap"],
  ["/whitepaper", "Whitepaper"],
  ["/proof", "Proof"],
  ["/stats", "Stats"],
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const navRef = useRef(null);
  const btnRef = useRef(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onClick = (e) => {
      if (!navRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [open]);
  return (
    <header className="topbar">
      <Link className="brand" to="/">
        <img src={media("brand-pfp.png")} alt="" />
        <span>JellySwarm</span>
      </Link>
      <button
        ref={btnRef}
        className="menu-button"
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        aria-controls="navigation"
        onClick={() => setOpen((v) => !v)}
      >
        <span></span>
        <span></span>
      </button>
      <nav ref={navRef} className={`navlinks${open ? " open" : ""}`} id="navigation" aria-label="Main navigation">
        {NAV.map(([to, label]) => (
          <NavLink key={to} to={to}>
            {label}
          </NavLink>
        ))}
        <LangToggle />
        <Link className="button primary" to="/app">
          Launch app <span aria-hidden="true">→</span>
        </Link>
      </nav>
    </header>
  );
}

const FOOTER_GROUPS = [
  ["Product", [["/swarm", "The swarm"], ["/how-it-works", "How it works"], ["/system", "The system"], ["/app", "Launch app"]]],
  ["Learn", [["/roadmap", "Roadmap"], ["/whitepaper", "Whitepaper"], ["/proof", "Public proof"]]],
  ["Developers", [["/docs", "API docs"], ["/sdk", "SDK"], ["/stats", "Stats"]]],
];

export function SiteFooter({ word = true }) {
  return (
    <footer>
      <div className="footer-grid">
        <div className="footer-brand">
          <Link className="brand" to="/">
            <img src={media("brand-pfp.png")} alt="" />
            JellySwarm
          </Link>
          <span className="muted">Little agents. Big teamwork.</span>
        </div>
        {FOOTER_GROUPS.map(([label, links]) => (
          <nav key={label} aria-label={label}>
            <span className="eyebrow">{label}</span>
            {links.map(([to, text]) => (
              <Link key={to} to={to}>
                {text}
              </Link>
            ))}
          </nav>
        ))}
      </div>
      <ContractAddress />
      {word && (
        <div className="footer-word wordmark" aria-hidden="true">
          JellySwarm
        </div>
      )}
      <div className="footer-bottom">
        <span>© 2026 JellySwarm · Live on Elysium</span>
        <span>Research tool. Not financial advice.</span>
      </div>
    </footer>
  );
}

/** Wraps a marketing page: header, main content with scroll reveals, footer. */
export function SitePage({ title, children, footerWord = false }) {
  const mainRef = useRef(null);
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = title ? `${title} — JellySwarm` : "JellySwarm — Little agents. Big teamwork.";
  }, [title]);
  useEffect(() => {
    window.scrollTo(0, 0);
    return reveal(mainRef.current);
  }, [pathname]);
  return (
    <>
      <SiteHeader />
      <main ref={mainRef}>{children}</main>
      <SiteFooter word={footerWord} />
    </>
  );
}

/** A row of bobbing jellies sitting on the planet horizon. */
export function HorizonCrew({ items }) {
  return (
    <div className="horizon-crew" aria-hidden="true">
      {items.map(([img, style], i) => (
        <img key={i} src={media(img)} alt="" style={style} />
      ))}
    </div>
  );
}

export const Planet = () => <div className="planet" aria-hidden="true" />;

/** Dark hero used by the content pages. */
export function PageHero({ eyebrow, title, lede, left = "jelly-sky.png", right = "jelly-c.png" }) {
  return (
    <section className="page-hero">
      <div className="hero-copy">
        <span className="eyebrow">{eyebrow}</span>
        <Words as="h1">{title}</Words>
        <p>{lede}</p>
      </div>
      <HorizonCrew
        items={[
          [left, { "--x": "8%", "--y": "26px", "--w": "120px" }],
          [right, { "--x": "80%", "--y": "30px", "--w": "124px", "--d": "-1.6s" }],
        ]}
      />
      <Planet />
    </section>
  );
}

/** Light editorial hero used by the Roadmap and Whitepaper. */
export function PaperHero({ eyebrow, title, lede, aside, jelly }) {
  return (
    <section className="paper-hero">
      <div className="inner">
        <span className="eyebrow">{eyebrow}</span>
        <Words as="h1">{title}</Words>
        <p>{lede}</p>
      </div>
      <img className="hero-jelly" src={media(jelly)} alt="" />
      <span className="aside">{aside}</span>
    </section>
  );
}

/** "Start a job" band with the planet horizon, used at the end of most pages. */
export function CtaBand({ eyebrow = "Ready?", title, lede = "From 0.30 USDC, paid on Elysium.", children, crew, planet = true }) {
  return (
    <section className="cta">
      <span className="eyebrow">{eyebrow}</span>
      <Words>{title || (<>Give the swarm <em>a task.</em></>)}</Words>
      <p>{lede}</p>
      {children || (
        <Link className="button primary" to="/app">
          Start a job <span aria-hidden="true">→</span>
        </Link>
      )}
      <HorizonCrew
        items={
          crew || [
            ["jelly-sky.png", { "--x": "12%", "--y": "30px", "--w": "96px" }],
            ["jelly-mint.png", { "--x": "78%", "--y": "34px", "--w": "118px", "--d": "-1.2s" }],
          ]
        }
      />
      {planet && <Planet />}
    </section>
  );
}

/** Closing on paper that points to the next document. */
export function EdOutro({ eyebrow, title, lede, to, label, jelly }) {
  return (
    <section className="ed-outro">
      <span className="eyebrow">{eyebrow}</span>
      <Words>{title}</Words>
      <p>{lede}</p>
      <Link className="button" to={to}>
        {label} <span aria-hidden="true">→</span>
      </Link>
      <img src={media(jelly)} alt="" />
    </section>
  );
}

export function SectionHead({ eyebrow, title, children, center = false, style }) {
  return (
    <div className={`section-head${center ? " center" : ""}`} style={style}>
      <span className="eyebrow">{eyebrow}</span>
      <Words>{title}</Words>
      {children && <p>{children}</p>}
    </div>
  );
}
