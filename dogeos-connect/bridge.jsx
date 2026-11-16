// DogeOS SDK bridge: exposes window.DogeOSConnect.open() -> EIP-1193 provider (embedded X-login wallet).
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { WalletConnectProvider, useWalletConnect, useAccount, useConnectors, ChainTypeEnum } from "@dogeos/dogeos-sdk";
import "@dogeos/dogeos-sdk/style.css";
const net = window.SHERIFF_NETWORK || {};
const chikyu = { id: net.chainId || 6281971, name: net.label || net.chainName || "DogeOS Chikyū Testnet", nativeCurrency: { name: "DOGE", symbol: "DOGE", decimals: 18 },
  rpcUrls: { default: { http: [net.rpcUrl || "https://rpc.testnet.dogeos.com/"] } },
  blockExplorers: { default: { name: "DogeOS L2Scan", url: net.altExplorer || net.explorer || "https://dogeos-testnet.l2scan.co" } }, testnet: net.isTestnet !== false };
let waiters = []; let api = null; let cur = null; // cur = latest {connected, address, provider} snapshot
function settle(ok, v) { const ws = waiters.splice(0); ws.forEach(w => ok ? w.res(v) : w.rej(v)); }
function Bridge() {
  const wc = useWalletConnect(); const acct = useAccount(); const conn = useConnectors();
  api = wc;
  const provider = acct.currentProvider || conn.currentProvider || null;
  cur = { connected: wc.isConnected, address: acct.address, provider };
  useEffect(() => { // resolve as soon as the embedded wallet is connected (closing the SDK modal so the game is visible)
    if (wc.isConnected && acct.address && provider && waiters.length) { settle(true, { provider, address: acct.address }); try { wc.closeModal(); } catch {} }
  }, [wc.isConnected, acct.address, provider]);
  useEffect(() => { if (!wc.isOpenModal && !wc.isConnected && !wc.isConnecting) settle(false, Object.assign(new Error("Sign-in cancelled"), { code: 4001 })); }, [wc.isOpenModal]);
  return null;
}
function socialBtn(provider) {
  if (provider === "google") return document.querySelector('[data-dogeos-social-login^="google"]');
  return [...document.querySelectorAll("button")].find(b => b.textContent.trim() === (provider === "x" ? "X" : provider));
}
function clickSocial(provider, t0 = Date.now()) {
  const b = socialBtn(provider);
  if (b && !b.disabled) return b.click();
  if (Date.now() - t0 < 5000) setTimeout(() => clickSocial(provider, t0), 100);
}
window.DogeOSConnect = {
  // open(provider?) — provider "google" | "x" presses that social button inside the DogeOS modal (same SDK flow/wallet as the modal itself)
  open(provider) { return new Promise((res, rej) => {
    if (!api) return rej(new Error("DogeOS SDK not ready"));
    // already signed in (session restored from an earlier visit): no state change will fire, so resolve right away
    if (cur && cur.connected && cur.address && cur.provider) return res({ provider: cur.provider, address: cur.address });
    waiters.push({ res, rej }); api.openModal();
    if (provider) clickSocial(provider);
  }); },
  cancel(err) { settle(false, err || Object.assign(new Error("Sign-in cancelled"), { code: 4001 })); try { api && api.closeModal(); } catch {} },
  state() { return cur && api ? { connected: cur.connected, hasProvider: !!cur.provider, connecting: api.isConnecting, open: api.isOpenModal, error: api.error } : null; },
  disconnect() { return api && api.disconnect(); },
};
const el = document.createElement("div"); document.body.appendChild(el);
createRoot(el).render(<WalletConnectProvider config={{ clientId: window.DOGEOS_CLIENT_ID, defaultConnectChain: ChainTypeEnum.EVM, chains: { evm: [chikyu] },
  login: { socialLogins: [{ type: "x" }, { type: "google" }], basicLogins: ["email"] } }}><Bridge /></WalletConnectProvider>);
