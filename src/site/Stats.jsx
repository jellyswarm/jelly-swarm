import React, { useEffect, useState } from "react";
import { SectionHead, SitePage, CtaBand } from "./Layout.jsx";
import { api, formatUsdc } from "../app/lib.js";

export default function Stats() {
  const [state, setState] = useState({ loading: true, data: null, error: "" });

  useEffect(() => {
    let alive = true;
    api("/stats")
      .then((res) => {
        if (!alive) return;
        if (!res.ok) return setState({ loading: false, data: null, error: "Stats aren't available right now." });
        setState({ loading: false, data: res.data, error: "" });
      })
      .catch(() => alive && setState({ loading: false, data: null, error: "Stats aren't available right now." }));
    return () => {
      alive = false;
    };
  }, []);

  const tiles = state.data
    ? [
        ["Jobs run", state.data.jobsRun.toLocaleString()],
        ["Agents run", state.data.agentsRun.toLocaleString()],
        ["Success rate", state.data.successRate == null ? "—" : `${Math.round(state.data.successRate * 100)}%`],
        ["Paid on Elysium", `${formatUsdc(state.data.totalPaidBaseUnits)} USDC`],
      ]
    : [];

  return (
    <SitePage title="Public stats">
      <section className="section">
        <div className="wrap">
          <SectionHead eyebrow="Public stats" title={<>Every swarm, <em>counted.</em></>}>
            Live numbers straight from the database and the payments recorded on Elysium. No cherry-picking.
          </SectionHead>
          {state.loading && <p className="muted">Loading…</p>}
          {state.error && <p className="muted">{state.error}</p>}
          {!state.loading && !state.error && (
            <div className="feature-grid">
              {tiles.map(([label, value]) => (
                <article className="feature" key={label}>
                  <h3>{value}</h3>
                  <p>{label}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
      <CtaBand
        eyebrow="Your turn"
        title={<>Add your own run <em>to these numbers.</em></>}
        lede="From 0.30 USDC, paid on Elysium."
        planet={false}
      />
    </SitePage>
  );
}
