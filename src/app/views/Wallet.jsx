import React, { useEffect, useState } from "react";
import { useAccount, useBalance, useReadContract } from "wagmi";
import { useAccountModal, useChainModal } from "@rainbow-me/rainbowkit";
import { erc20Abi } from "viem";
import { EXPLORER, USDC, elysium } from "../wallet.js";
import { formatUsdc, short } from "../lib.js";
import { useToast } from "../Toasts.jsx";
import { useEnsureWallet } from "../WalletGate.jsx";
import { CAPS_EVENT, getCaps, setCaps } from "../spendingCaps.js";
import { isSignedIn, pushCaps, signIn, signOut, sync, useSession } from "../session.js";
import { BusyButton } from "./parts.jsx";

function SpendingCaps() {
  const toast = useToast();
  const { address } = useAccount();
  useSession(); // re-render when sign-in changes
  const signedIn = isSignedIn(address);
  const initial = getCaps();
  const [perJob, setPerJob] = useState(initial.perJobCapUsdc ?? "");
  const [daily, setDaily] = useState(initial.dailyBudgetUsdc ?? "");

  // Caps can change from a sync with another device.
  useEffect(() => {
    const refresh = () => {
      const caps = getCaps();
      setPerJob(caps.perJobCapUsdc ?? "");
      setDaily(caps.dailyBudgetUsdc ?? "");
    };
    window.addEventListener(CAPS_EVENT, refresh);
    return () => window.removeEventListener(CAPS_EVENT, refresh);
  }, []);

  const save = async (e) => {
    e.preventDefault();
    const perJobCapUsdc = perJob === "" ? null : Number(perJob);
    const dailyBudgetUsdc = daily === "" ? null : Number(daily);
    if ((perJobCapUsdc != null && !(perJobCapUsdc > 0)) || (dailyBudgetUsdc != null && !(dailyBudgetUsdc > 0))) {
      return toast("Caps need to be a positive number, or left blank for no cap.", "warn");
    }
    setCaps({ perJobCapUsdc, dailyBudgetUsdc });
    try {
      if (await pushCaps(address, { perJobCapUsdc, dailyBudgetUsdc })) {
        return toast("Spending caps saved to your wallet. They'll follow you to every device you sign in on.", "success");
      }
    } catch {
      return toast("Saved on this device. We couldn't save them to your wallet right now.", "warn");
    }
    toast("Spending caps saved on this device.", "success");
  };

  return (
    <div className="panel" style={{ marginTop: 18 }}>
      <span className="eyebrow">Spending caps</span>
      <h2 style={{ fontSize: 20, margin: "6px 0 4px" }}>Warn me before I overspend</h2>
      <p className="muted" style={{ marginBottom: 14 }}>
        {signedIn
          ? "Saved to your wallet and synced to every device you sign in on."
          : "Saved on this device. Sign in to keep them on every device."}{" "}
        JellySwarm will warn you before a quote crosses these, but never blocks you outright.
      </p>
      <form onSubmit={save} className="field-row caps-fields">
        <div>
          <label className="field-label" htmlFor="per-job-cap">
            Per-job cap (USDC)
          </label>
          <input id="per-job-cap" type="number" min="0" step="0.01" placeholder="No cap" value={perJob} onChange={(e) => setPerJob(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="daily-budget">
            Daily budget (USDC)
          </label>
          <input id="daily-budget" type="number" min="0" step="0.01" placeholder="No cap" value={daily} onChange={(e) => setDaily(e.target.value)} />
        </div>
      </form>
      <button className="button primary" type="button" onClick={save} style={{ marginTop: 14 }}>
        Save caps
      </button>
    </div>
  );
}

function SyncCard({ address }) {
  const toast = useToast();
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const signedIn = isSignedIn(address);
  const mine = session.address?.toLowerCase() === address.toLowerCase();
  const syncing = mine && session.status === "syncing";

  const run = async (fn, done) => {
    setBusy(true);
    try {
      const count = await fn();
      if (done) toast(typeof done === "function" ? done(count) : done, "success");
    } catch (e) {
      toast(e.message || "Couldn't sync right now.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel sync-card" style={{ marginTop: 18 }}>
      <div>
        <span className="eyebrow">Sync across devices</span>
        {signedIn ? (
          <>
            <h2>You're signed in</h2>
            <p className="muted">
              {syncing
                ? "Syncing your jobs and settings…"
                : mine && session.syncedAt
                  ? `${session.count} jobs from your wallet · synced ${new Date(session.syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : "Your jobs, unpaid quotes and spending caps follow this wallet to any device."}
            </p>
          </>
        ) : (
          <>
            <h2>Take your jobs anywhere</h2>
            <p className="muted">
              Sign in with one free signature to bring your jobs, unpaid quotes and spending caps to any device. It's not a
              transaction, and it lasts 7 days.
            </p>
          </>
        )}
      </div>
      <div className="sync-actions">
        {signedIn ? (
          <>
            <BusyButton className="button small" type="button" busy={busy || syncing} busyLabel="Syncing…" onClick={() => run(() => sync(address), "Synced.")}>
              Sync now
            </BusyButton>
            <button className="button small" type="button" onClick={() => { signOut(address); toast("Signed out on this browser.", "success"); }}>
              Sign out
            </button>
            <button
              className="copy-btn"
              type="button"
              onClick={() => { signOut(address, { forget: true }); toast("Signed out and removed this wallet's jobs from this browser.", "success"); }}
            >
              Sign out and remove my jobs from this browser
            </button>
          </>
        ) : (
          <BusyButton
            className="button primary small"
            type="button"
            id="sign-in-sync"
            busy={busy}
            busyLabel="Check your wallet…"
            onClick={() => run(() => signIn(address), (n) => (n ? `Signed in. Loaded ${n} jobs from your wallet.` : "Signed in. Your wallet has no jobs yet."))}
          >
            Sign in to sync
          </BusyButton>
        )}
      </div>
    </div>
  );
}

export default function WalletView() {
  const { address, isConnected, chainId } = useAccount();
  const { openAccountModal } = useAccountModal();
  const { openChainModal } = useChainModal();
  const ensureWallet = useEnsureWallet();
  const toast = useToast();
  const usdc = useReadContract({
    chainId: elysium.id,
    address: USDC,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address) },
  });
  const hype = useBalance({ chainId: elysium.id, address, query: { enabled: Boolean(address) } });

  if (!isConnected) {
    return (
      <>
        <div className="panel connect-card">
          <img src="/media/jelly-cube.png" alt="" />
          <span className="eyebrow">Wallet</span>
          <h2>Connect a wallet to pay for jobs.</h2>
          <p className="muted">
            Pick any EVM wallet. You'll pay in USDC on Elysium and need a little HYPE for gas. JellySwarm never sees your keys.
          </p>
          <button className="button primary" type="button" onClick={() => ensureWallet().catch((e) => toast(e.message, "warn"))}>
            Connect wallet
          </button>
        </div>
        <SpendingCaps />
      </>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      toast("Address copied.", "success");
    } catch {
      toast("Couldn't copy. Select the address and copy it instead.", "warn");
    }
  };
  const show = (q, fmt) => (q.isLoading ? "…" : q.isError || q.data == null ? "—" : fmt(q.data));

  return (
    <>
    <div className="wallet-grid">
      <div>
        <div className="address-card">
          <span className="eyebrow">Connected wallet</span>
          <div className="addr">{address}</div>
          <div className="actions">
            <button className="button light small" type="button" onClick={copy}>
              Copy address
            </button>
            <a className="button light small" href={`${EXPLORER}/address/${address}`} target="_blank" rel="noopener">
              View on explorer
            </a>
            <button className="button light small" type="button" onClick={openAccountModal}>
              Manage
            </button>
          </div>
        </div>
        <div className="balance-row">
          <div className="balance">
            <span className="eyebrow">USDC</span>
            <strong>{show(usdc, formatUsdc)}</strong>
            <small>For paying jobs</small>
          </div>
          <div className="balance">
            <span className="eyebrow">HYPE</span>
            <strong>{show(hype, (b) => (Number(b.value) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 4 }))}</strong>
            <small>For gas</small>
          </div>
        </div>
        {chainId !== elysium.id && (
          <div className="notice" style={{ marginTop: 14 }}>
            Your wallet is on another network.{" "}
            <button className="copy-btn" type="button" onClick={openChainModal}>
              Switch to Elysium
            </button>
          </div>
        )}
      </div>
      <aside className="panel">
        <span className="eyebrow">Network</span>
        <h2 style={{ fontSize: 24, margin: "8px 0 14px" }}>Elysium</h2>
        <dl className="kv">
          <div>
            <dt>Chain ID</dt>
            <dd>99901</dd>
          </div>
          <div>
            <dt>Gas token</dt>
            <dd>HYPE</dd>
          </div>
          <div>
            <dt>USDC</dt>
            <dd>{short(USDC, 8, 6)}</dd>
          </div>
          <div>
            <dt>Explorer</dt>
            <dd>
              <a href={EXPLORER} target="_blank" rel="noopener">
                elysium.kinetiq.xyz
              </a>
            </dd>
          </div>
        </dl>
        <p className="fine left" style={{ marginTop: 16 }}>
          Each job is one USDC transfer you approve yourself, plus a free signature that ties it to your job. Signing in is one
          more free signature. JellySwarm never asks for token approvals.
        </p>
      </aside>
    </div>
    <SyncCard address={address} />
    <SpendingCaps />
    </>
  );
}
