// @ts-nocheck  -- migrated from the single-file admin page; add types gradually
import "./admin.css";
import { emailKey } from "./emailKey";
    import { initializeApp } from "firebase/app";
    import {
      getAuth,
      GoogleAuthProvider,
      signInWithPopup,
      signOut,
      onAuthStateChanged
    } from "firebase/auth";
    import {
      getFirestore,
      collection,
      doc,
      setDoc,
      updateDoc,
      deleteDoc,
      onSnapshot
    } from "firebase/firestore";

    const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase();
    const APP_ID = import.meta.env.VITE_APP_ID || "book-and-chai-japan";

    const firebaseConfig = {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
    };

    // Named app = separate sign-in storage. Without this, the admin page and the
    // member site share one sign-in per browser, and signing out a non-admin here
    // also signs out the member site's anonymous visitor in other tabs.
    const app = initializeApp(firebaseConfig, "admin");
    const auth = getAuth(app);
    const db = getFirestore(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    let activeTab = "members";
    let unsubscribers = [];
    const store = {
      members: [],
      books: [],
      requests: [],
      confirmations: [],
      deletions: []
    };

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.remove("hidden");
      setTimeout(() => el.classList.add("hidden"), 3200);
    }

    function fmtDate(ts) {
      if (!ts) return "—";
      const d = new Date(Number(ts));
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleString("en-JP", {
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    }

    function esc(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function emailStatusBadge(sentFlag, errText, formspreeLogged) {
      let emailBadge = "";
      if (sentFlag === true) {
        emailBadge = `<span class="badge-sent inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Sent ✓</span>`;
      } else if (sentFlag === false) {
        const titleAttr = errText ? ` title="${esc(errText)}"` : "";
        emailBadge = `<span${titleAttr} class="badge-failed inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Failed</span>`;
        if (errText) {
          emailBadge += `<div class="text-[10px] text-[#a85d43] mt-0.5 max-w-[180px] truncate" title="${esc(errText)}">${esc(errText)}</div>`;
        }
      } else {
        emailBadge = `<span class="badge-unknown inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">Pre-log entry</span>`;
      }

      const fsNote = formspreeLogged === true
        ? `<div class="text-[10px] text-[#29483d] mt-0.5">Formspree ✓</div>`
        : formspreeLogged === false
        ? `<div class="text-[10px] text-[#a85d43] mt-0.5">Formspree ✕</div>`
        : "";

      return emailBadge + fsNote;
    }

    // Members who joined before the one-email-per-member check have no
    // member_emails entry; add one so their email can't be reused.
    let emailsBackfilled = false;
    async function backfillMemberEmails(members) {
      if (emailsBackfilled) return;
      emailsBackfilled = true;
      for (const m of members) {
        if (!m.email) continue;
        try {
          const ref = doc(db, "artifacts", APP_ID, "public", "data", "member_emails", await emailKey(m.email));
          await setDoc(ref, { createdAt: m.createdAt || Date.now() });
        } catch (err) {
          console.error("member_emails backfill error for", m.id, err);
        }
      }
    }

    function startListeners() {
      stopListeners();
      const base = ["artifacts", APP_ID, "public", "data"];

      const bind = (colName, sortField) => {
        const colRef = collection(db, ...base, colName);
        const unsub = onSnapshot(
          colRef,
          (snap) => {
            const rows = [];
            snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
            rows.sort((a, b) => (b[sortField] || b.createdAt || 0) - (a[sortField] || a.createdAt || 0));
            store[colName] = rows;
            if (colName === "members") backfillMemberEmails(rows);
            updateKPIs();
            renderTable();
          },
          (err) => {
            console.error(`Error loading ${colName}:`, err);
            showToast(`Firestore read error on ${colName}: ${err.message}`);
          }
        );
        unsubscribers.push(unsub);
      };

      bind("members", "createdAt");
      bind("books", "createdAt");
      bind("requests", "createdAt");
      bind("confirmations", "confirmedAt");
      bind("deletions", "deletedAt");
    }

    function stopListeners() {
      unsubscribers.forEach((fn) => fn());
      unsubscribers = [];
    }

    function updateKPIs() {
      document.getElementById("kpi-members").textContent = store.members.length;
      document.getElementById("kpi-books").textContent = store.books.length;
      document.getElementById("kpi-available").textContent = store.books.filter((b) => b.status === "Available").length;
      document.getElementById("kpi-requests").textContent = store.requests.length;
      document.getElementById("kpi-confirmations").textContent = store.confirmations.length;

      document.getElementById("count-members").textContent = store.members.length;
      document.getElementById("count-books").textContent = store.books.length;
      document.getElementById("count-requests").textContent = store.requests.length;
      document.getElementById("count-confirmations").textContent = store.confirmations.length;
      document.getElementById("count-deletions").textContent = store.deletions.length;
    }

    function renderTable() {
      const q = (document.getElementById("admin-search").value || "").trim().toLowerCase();
      const head = document.getElementById("table-head");
      const body = document.getElementById("table-body");
      const empty = document.getElementById("table-empty");

      const filterRows = (rows) => {
        if (!q) return rows;
        return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
      };

      if (activeTab === "members") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Member ID</th>
            <th class="py-3 px-4">Name</th>
            <th class="py-3 px-4">Email & Phone</th>
            <th class="py-3 px-4">City</th>
            <th class="py-3 px-4">Vouch / Book Idea</th>
            <th class="py-3 px-4">Welcome Email</th>
            <th class="py-3 px-4">Joined</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(store.members);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((m) => `
          <tr class="hover:bg-[#f7f4ec]/70">
            <td class="py-3 px-4 font-semibold text-[#29483d] whitespace-nowrap">${esc(m.memberId || m.id)}</td>
            <td class="py-3 px-4 font-medium">${esc(m.name)}</td>
            <td class="py-3 px-4">
              <div>${esc(m.email)}</div>
              <div class="text-[11px] text-[#77766b]">${esc(m.phone || "")}</div>
            </td>
            <td class="py-3 px-4">${esc(m.city)}</td>
            <td class="py-3 px-4 max-w-xs">
              <div>${esc(m.vouch)}</div>
              ${m.bookIdea ? `<div class="text-[11px] text-[#77766b] mt-0.5">Books: ${esc(m.bookIdea)}</div>` : ""}
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(m.welcomeEmailSent, m.welcomeEmailError, m.formspreeLogged)}</td>
            <td class="py-3 px-4 text-[#77766b] whitespace-nowrap">${fmtDate(m.createdAt)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-delete-member="${esc(m.id)}" class="text-[#a85d43] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>
        `).join("");
      } else if (activeTab === "books") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">Tier</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">City</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4">Borrower Email</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(store.books);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((b) => `
          <tr class="hover:bg-[#f7f4ec]/70">
            <td class="py-3 px-4">
              <div class="font-medium text-[#1d352d]">${esc(b.title)}</div>
              <div class="text-[11px] text-[#77766b]">by ${esc(b.author)}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${b.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
            <td class="py-3 px-4">
              <div>${esc(b.owner)} <span class="text-[11px] text-[#77766b]">(${esc(b.ownerMemberId || "")})</span></div>
              <div class="text-[11px] text-[#77766b]">${esc(b.ownerEmail)}</div>
            </td>
            <td class="py-3 px-4">${esc(b.city)}</td>
            <td class="py-3 px-4 whitespace-nowrap">
              <select data-book-id="${esc(b.id)}" class="book-status-select px-2.5 py-1 rounded-lg border border-[#ded8ca] bg-[#fffdf8] text-xs">
                <option value="Available" ${b.status === "Available" ? "selected" : ""}>Available</option>
                <option value="Requested" ${b.status === "Requested" ? "selected" : ""}>Requested</option>
                <option value="Borrowed" ${b.status === "Borrowed" ? "selected" : ""}>Borrowed</option>
              </select>
            </td>
            <td class="py-3 px-4 text-[#77766b]">${esc(b.borrowerEmail || "—")}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-delete-book="${esc(b.id)}" class="text-[#a85d43] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>
        `).join("");
      } else if (activeTab === "requests") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Type</th>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">Requester</th>
            <th class="py-3 px-4">Handoff & Station</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">Request Email</th>
            <th class="py-3 px-4">Requested At</th>
          </tr>`;
        const rows = filterRows(store.requests);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((r) => `
          <tr class="hover:bg-[#f7f4ec]/70">
            <td class="py-3 px-4 whitespace-nowrap font-medium text-[#a85d43]">${esc(r.type || "Request")}</td>
            <td class="py-3 px-4 font-medium">${esc(r.bookTitle)}</td>
            <td class="py-3 px-4">
              <div>${esc(r.requesterName)}</div>
              <div class="text-[11px] text-[#77766b]">${esc(r.requesterContact)}</div>
            </td>
            <td class="py-3 px-4">
              <div>${esc(r.handoff)}</div>
              <div class="text-[11px] text-[#77766b]">${esc(r.station)}</div>
            </td>
            <td class="py-3 px-4">
              <div>${esc(r.owner)}</div>
              <div class="text-[11px] text-[#77766b]">${esc(r.ownerEmail)}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(r.requestEmailSent, r.requestEmailError, r.formspreeLogged)}</td>
            <td class="py-3 px-4 text-[#77766b] whitespace-nowrap">${fmtDate(r.createdAt)}</td>
          </tr>
        `).join("");
      } else if (activeTab === "confirmations") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">New Status</th>
            <th class="py-3 px-4">Verified By</th>
            <th class="py-3 px-4">Member ID</th>
            <th class="py-3 px-4">Recipient Email</th>
            <th class="py-3 px-4">Follow Up</th>
            <th class="py-3 px-4">Confirmed At</th>
          </tr>`;
        const rows = filterRows(store.confirmations);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((c) => {
          const needsFollowUp = c.actionType === "checkin_flag" || Boolean(c.followUpRequired);
          const followUpCell = needsFollowUp
            ? `<span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#a85d43]/12 text-[#a85d43] border border-[#a85d43]/30">Follow up</span>`
            : `<span class="text-[#77766b]">—</span>`;
          return `
          <tr class="hover:bg-[#f7f4ec]/70">
            <td class="py-3 px-4 font-medium">${esc(c.bookTitle)}</td>
            <td class="py-3 px-4 whitespace-nowrap font-semibold text-[#29483d]">${esc(c.newStatus)}</td>
            <td class="py-3 px-4">${esc(c.verifiedByEmail)}</td>
            <td class="py-3 px-4 whitespace-nowrap">${esc(c.memberId)}</td>
            <td class="py-3 px-4 text-[#77766b]">${esc(c.recipientEmail || "—")}</td>
            <td class="py-3 px-4 whitespace-nowrap">${followUpCell}</td>
            <td class="py-3 px-4 text-[#77766b] whitespace-nowrap">${fmtDate(c.confirmedAt)}</td>
          </tr>`;
        }).join("");
      } else if (activeTab === "deletions") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Deleted Book</th>
            <th class="py-3 px-4">Tier</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">Last Status</th>
            <th class="py-3 px-4">Source</th>
            <th class="py-3 px-4">Deleted At</th>
          </tr>`;
        const rows = filterRows(store.deletions);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((d) => `
          <tr class="hover:bg-[#f7f4ec]/70">
            <td class="py-3 px-4">
              <div class="font-medium text-[#1d352d]">${esc(d.title)}</div>
              <div class="text-[11px] text-[#77766b]">by ${esc(d.author || "—")}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${d.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
            <td class="py-3 px-4">
              <div>${esc(d.owner || "—")} <span class="text-[11px] text-[#77766b]">(${esc(d.ownerMemberId || "")})</span></div>
              <div class="text-[11px] text-[#77766b]">${esc(d.ownerEmail || "")}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${esc(d.lastStatus || "—")}</td>
            <td class="py-3 px-4 text-[#77766b] whitespace-nowrap">${esc(d.deletedVia || "Admin Dashboard")}</td>
            <td class="py-3 px-4 text-[#77766b] whitespace-nowrap">${fmtDate(d.deletedAt)}</td>
          </tr>
        `).join("");
      }
    }

    document.getElementById("table-body").addEventListener("change", async (e) => {
      const select = e.target.closest(".book-status-select");
      if (!select) return;
      const bookId = select.dataset.bookId;
      const newStatus = select.value;
      try {
        const ref = doc(db, "artifacts", APP_ID, "public", "data", "books", bookId);
        await updateDoc(ref, { status: newStatus });
        showToast(`Book status updated to ${newStatus}`);
      } catch (err) {
        showToast(`Failed to update status: ${err.message}`);
      }
    });

    document.getElementById("table-body").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-delete-member]");
      if (!btn) return;
      const memberId = btn.dataset.deleteMember;
      const member = store.members.find((m) => String(m.id) === String(memberId));
      const label = member?.name ? `${member.name} (${memberId})` : memberId;
      if (!confirm(`Delete member ${label} permanently? Their member ID will stop working for listing or requesting books.`)) return;
      try {
        await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "member_directory", memberId));
        await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "members", memberId));
        if (member?.email) {
          // Free the email so this person can join again later.
          await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "member_emails", await emailKey(member.email)));
        }
        showToast(`Member ${memberId} deleted.`);
      } catch (err) {
        showToast(`Failed to delete member: ${err.message}`);
      }
    });

    document.getElementById("table-body").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-delete-book]");
      if (!btn) return;
      const bookId = btn.dataset.deleteBook;
      const bookObj = store.books.find((b) => String(b.id) === String(bookId));
      if (!confirm("Delete this book from the public shelf permanently? A deletion audit entry will be recorded.")) return;
      try {
        const nowTs = Date.now();
        const delId = `${nowTs}_${String(bookId)}`;
        const delRef = doc(db, "artifacts", APP_ID, "public", "data", "deletions", delId);
        await setDoc(delRef, {
          bookId: String(bookId),
          title: bookObj?.title || "Unknown Title",
          author: bookObj?.author || "",
          tier: bookObj?.tier || "",
          owner: bookObj?.owner || "",
          ownerEmail: bookObj?.ownerEmail || "",
          ownerMemberId: bookObj?.ownerMemberId || "",
          lastStatus: bookObj?.status || "",
          deletedVia: "Admin Dashboard",
          deletedBy: ADMIN_EMAIL,
          deletedAt: nowTs
        });
        const ref = doc(db, "artifacts", APP_ID, "public", "data", "books", bookId);
        await deleteDoc(ref);
        showToast("Book deleted and logged in Deleted Books.");
      } catch (err) {
        showToast(`Failed to delete book: ${err.message}`);
      }
    });

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeTab = btn.dataset.tab;
        renderTable();
      });
    });

    document.getElementById("admin-search").addEventListener("input", renderTable);

    document.getElementById("export-csv-btn").addEventListener("click", () => {
      const rows = store[activeTab] || [];
      if (!rows.length) {
        showToast("Nothing to export in this tab.");
        return;
      }
      const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
      const csv = [
        headers.join(","),
        ...rows.map((r) =>
          headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")
        )
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `book-and-chai-${activeTab}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("signin-btn").addEventListener("click", async () => {
      const errBox = document.getElementById("gate-error");
      errBox.classList.add("hidden");
      try {
        await signInWithPopup(auth, provider);
      } catch (err) {
        errBox.textContent = err.message || "Google sign-in failed.";
        errBox.classList.remove("hidden");
      }
    });

    document.getElementById("signout-btn").addEventListener("click", () => signOut(auth));

    onAuthStateChanged(auth, async (user) => {
      const gate = document.getElementById("gate-screen");
      const dash = document.getElementById("dashboard");
      const controls = document.getElementById("auth-controls");
      const errBox = document.getElementById("gate-error");

      if (!user) {
        stopListeners();
        gate.classList.remove("hidden");
        dash.classList.add("hidden");
        controls.classList.add("hidden");
        return;
      }

      if ((user.email || "").toLowerCase() !== ADMIN_EMAIL) {
        await signOut(auth);
        errBox.textContent = `Access denied for ${user.email || "this account"}. Please sign in with ${ADMIN_EMAIL}.`;
        errBox.classList.remove("hidden");
        return;
      }

      document.getElementById("admin-email-badge").textContent = user.email;
      gate.classList.add("hidden");
      dash.classList.remove("hidden");
      controls.classList.remove("hidden");
      startListeners();
    });
