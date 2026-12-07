// @ts-nocheck  -- admin page code, like src/admin.ts
// Admin page: "Email switches" panel. One row per email / Formspree copy the
// site sends (src/emailSwitchList.ts), with a Production and a Test column.
// Each column is stored in that project's own database (meta/email_switches).
// This page is signed in to its own project; the other project's column needs
// one extra Google sign-in ("Connect"), kept by the browser after that.

import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { doc, getFirestore, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { EMAIL_SWITCHES, EMAIL_SWITCHES_DOC, defaultSwitch } from "./emailSwitchList";
import { firebaseConfigFor, SITE_URLS } from "./environments";

const ENVS = ["production", "test"];
const LABEL = { production: "Production", test: "Test" };

export function setupEmailSwitches({ dbEnv, db, auth, provider, adminEmail, appId, esc }) {
  const otherEnv = dbEnv === "test" ? "production" : "test";
  const otherApp = initializeApp(firebaseConfigFor(otherEnv), "admin-switches-" + otherEnv);
  const conn = {
    [dbEnv]: { db, auth, data: null, error: "", unsub: null, connected: false },
    [otherEnv]: { db: getFirestore(otherApp), auth: getAuth(otherApp), data: null, error: "", unsub: null, connected: false }
  };
  const ref = (env) => doc(conn[env].db, "artifacts", appId, "public", "data", ...EMAIL_SWITCHES_DOC);
  const isAdmin = (user) => (user?.email || "").toLowerCase() === adminEmail;

  function listen(env) {
    const c = conn[env];
    if (c.unsub) return;
    c.connected = true;
    c.unsub = onSnapshot(
      ref(env),
      (snap) => { c.data = snap.exists() ? snap.data() : {}; c.error = ""; render(); },
      (err) => { c.error = `Can't read: ${err.code || err.message}`; render(); }
    );
  }
  function stop(env) {
    const c = conn[env];
    if (c.unsub) c.unsub();
    Object.assign(c, { unsub: null, data: null, connected: false });
  }

  const value = (env, key) => {
    const saved = conn[env].data?.[key];
    return typeof saved === "boolean" ? saved : defaultSwitch(key, env);
  };
  const usable = (env, s) => !(env === "test" && s.productionOnly);

  async function save(env, changes) {
    const c = conn[env];
    try {
      await setDoc(ref(env), { ...changes, updatedAt: serverTimestamp(), updatedBy: c.auth.currentUser?.email || "" }, { merge: true });
      c.error = "";
    } catch (err) {
      c.error = `Not saved: ${err.code || err.message}`;
    }
    render();
  }

  async function connect(env) {
    const c = conn[env];
    c.error = "";
    render();
    try {
      const cred = await signInWithPopup(c.auth, provider);
      if (!isAdmin(cred.user)) {
        await c.auth.signOut();
        c.error = `Signed in as ${cred.user.email}; use ${adminEmail}.`;
      }
    } catch (err) {
      c.error = err?.code === "auth/unauthorized-domain"
        ? `Add ${location.hostname} to ${LABEL[env]}'s Firebase Authentication → Authorized domains.`
        : err?.code === "auth/operation-not-allowed"
          ? `Turn on Google sign-in in ${LABEL[env]}'s Firebase Authentication.`
          : `Couldn't connect: ${err?.code || err?.message}`;
    }
    render();
  }

  onAuthStateChanged(conn[otherEnv].auth, (user) => {
    if (isAdmin(user)) listen(otherEnv);
    else stop(otherEnv);
    render();
  });

  function headCell(env) {
    const c = conn[env];
    const here = env === dbEnv ? ` <span class="text-[10px] font-normal text-[#5f6577]">(this site)</span>` : "";
    let tools = "";
    if (c.connected && c.data) {
      tools = `<div class="mt-1 flex gap-1 justify-center">
        <button type="button" class="sw-all" data-sw-all="${env}" data-on="true">All on</button>
        <button type="button" class="sw-all" data-sw-all="${env}" data-on="false">All off</button></div>`;
    } else if (env !== dbEnv) {
      tools = `<div class="mt-1"><button type="button" class="sw-all" data-sw-connect="${env}">Connect</button></div>`;
    }
    const err = c.error ? `<div class="mt-1 text-[10px] font-normal normal-case tracking-normal text-[#b4532f] max-w-[180px] mx-auto">${esc(c.error)}</div>` : "";
    return `<th class="py-2.5 px-3 text-center"><a href="${SITE_URLS[env]}" target="_blank" rel="noopener" class="hover:underline">${LABEL[env]}</a>${here}${tools}${err}</th>`;
  }

  function cell(env, s) {
    const c = conn[env];
    if (!usable(env, s)) return `<td class="py-2.5 px-3 text-center text-[#9aa0ae]" title="The mail helper only works for production">—</td>`;
    if (!c.connected || !c.data) return `<td class="py-2.5 px-3 text-center text-[#9aa0ae]">…</td>`;
    const on = value(env, s.key);
    const saved = typeof c.data[s.key] === "boolean";
    return `<td class="py-2.5 px-3 text-center">
      <label class="sw" title="${saved ? "" : "Not saved yet: showing the default"}">
        <input type="checkbox" data-sw-env="${env}" data-sw-key="${s.key}"${on ? " checked" : ""} />
        <span class="sw-track" aria-hidden="true"></span>
        <span class="sw-text">${on ? "On" : "Off"}${saved ? "" : "*"}</span>
      </label></td>`;
  }

  function render() {
    const table = document.getElementById("emailsw-table");
    if (!table) return;
    table.innerHTML = `
      <thead class="text-[11px] uppercase tracking-wider text-[#5f6577] border-b border-[#e4e6ee]">
        <tr><th class="py-2.5 px-3 text-left">Email / form copy</th><th class="py-2.5 px-3 text-left">Service</th>${ENVS.map(headCell).join("")}</tr>
      </thead>
      <tbody class="divide-y divide-[#e4e6ee]">
        ${EMAIL_SWITCHES.map((s) => `<tr>
          <td class="py-2.5 px-3">${esc(s.label)}</td>
          <td class="py-2.5 px-3"><span class="sw-service sw-${s.service.replace(/\s/g, "").toLowerCase()}">${esc(s.service)}</span></td>
          ${ENVS.map((env) => cell(env, s)).join("")}
        </tr>`).join("")}
      </tbody>`;
    const count = (env) => {
      const c = conn[env];
      if (!c.connected || !c.data) return `${LABEL[env]} –`;
      const list = EMAIL_SWITCHES.filter((s) => usable(env, s));
      return `${LABEL[env]} ${list.filter((s) => value(env, s.key)).length}/${list.length} on`;
    };
    document.getElementById("emailsw-summary").textContent = ENVS.map(count).join(" · ");
  }

  document.getElementById("emailsw-table").addEventListener("change", (e) => {
    const box = e.target.closest("[data-sw-key]");
    if (box) save(box.dataset.swEnv, { [box.dataset.swKey]: box.checked });
  });
  document.getElementById("emailsw-table").addEventListener("click", (e) => {
    const all = e.target.closest("[data-sw-all]");
    if (all) {
      const env = all.dataset.swAll;
      const on = all.dataset.on === "true";
      if (env === "production" && !on && !confirm("Turn off ALL emails and form copies on production? Real members will get no emails.")) return;
      const changes = {};
      EMAIL_SWITCHES.filter((s) => usable(env, s)).forEach((s) => (changes[s.key] = on));
      save(env, changes);
    }
    const c = e.target.closest("[data-sw-connect]");
    if (c) connect(c.dataset.swConnect);
  });

  render();
  return {
    // Called when this page's admin sign-in starts / ends.
    start() { listen(dbEnv); render(); },
    stop() { stop(dbEnv); render(); }
  };
}
