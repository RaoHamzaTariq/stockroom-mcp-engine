const SHARED_STYLES = `
  @import url("https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap");
  :root {
    color-scheme: light dark;
    --bg: #f4f4f5; --card: #ffffff; --text: #18181b; --muted: #52525b; --line: #d4d4d8;
    --lime: #84cc16; --lime-hover: #a3e635; --on-lime: #1a2e05; --error: #b91c1c;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #09090b; --card: #18181b; --text: #fafafa; --muted: #a1a1aa; --line: #3f3f46; --error: #f87171; }
  }
  * { box-sizing: border-box; }
  body {
    font-family: "Space Grotesk", ui-sans-serif, system-ui, sans-serif;
    background: var(--bg);
    color: var(--text);
    margin: 0;
    display: grid;
    place-items: center;
    min-height: 100vh;
    padding: 16px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--line);
    border-top: 4px solid var(--lime);
    border-radius: 14px;
    padding: 28px;
    width: 100%;
    max-width: 410px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
  }
  h2 { margin: 0 0 6px; font-size: 20px; }
  .sub { margin: 0 0 20px; color: var(--muted); font-size: 14px; line-height: 1.5; }
  label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
  input {
    width: 100%;
    padding: 10px 12px;
    margin-bottom: 14px;
    border: 1px solid var(--line);
    border-radius: 8px;
    font: inherit;
    font-size: 14px;
    background: var(--bg);
    color: var(--text);
  }
  input:focus-visible, button:focus-visible { outline: 3px solid var(--lime); outline-offset: 2px; }
  .actions { display: flex; gap: 10px; }
  button {
    width: 100%;
    padding: 11px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    font: inherit;
    font-weight: 600;
    font-size: 14px;
  }
  .btn-primary { background: var(--lime); color: var(--on-lime); }
  .btn-primary:hover { background: var(--lime-hover); }
  .btn-secondary { background: transparent; color: var(--text); border: 1px solid var(--line); }
  button:disabled { opacity: 0.6; cursor: not-allowed; }
  .err { color: var(--error); font-size: 13px; margin-top: 12px; min-height: 18px; }
`;

export function renderSignInPage(): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sign in — Stockroom Inventory</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    <h2>Stockroom Inventory</h2>
    <p class="sub">Sign in or create an account to connect your AI assistant.</p>
    <form id="form" novalidate>
      <label for="email">Work Email</label>
      <input type="email" id="email" placeholder="you@company.com" required />
      <label for="password">Password</label>
      <input type="password" id="password" placeholder="At least 8 characters" required minlength="8" />
      <label for="companyName">Company Name <span style="font-weight:400;color:#64748b">(new accounts)</span></label>
      <input type="text" id="companyName" placeholder="e.g. Acme Warehouse" />
      <button type="submit" id="submitBtn" class="btn-primary">Continue</button>
      <p id="err" class="err" role="alert"></p>
    </form>
  </div>
  <script>
    const qs = window.location.search;
    const form = document.getElementById("form");
    const btn = document.getElementById("submitBtn");
    const errEl = document.getElementById("err");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.textContent = "";
      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;

      if (!email || !email.includes("@")) {
        errEl.textContent = "Please enter a valid email address.";
        return;
      }
      if (password.length < 8) {
        errEl.textContent = "Password must be at least 8 characters.";
        return;
      }

      btn.disabled = true;
      btn.textContent = "Signing in...";

      try {
        let isNewAccount = false;
        let res = await fetch("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });

        if (!res.ok) {
          isNewAccount = true;
          res = await fetch("/api/auth/sign-up/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password, name: email.split("@")[0] }),
          });
        }

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          errEl.textContent = data.message || "Invalid email or password.";
          return;
        }

        const companyName = document.getElementById("companyName").value.trim();
        if (isNewAccount && companyName) {
          await fetch("/api/auth/create-company", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: companyName }),
          });
        }

        const companiesRes = await fetch("/api/auth/companies");
        if (companiesRes.ok) {
          const { companies } = await companiesRes.json();
          if (Array.isArray(companies) && companies.length > 1) {
            window.location.href = "/api/auth/select-company" + qs;
            return;
          }
        }

        window.location.href = "/api/auth/oauth2/authorize" + qs;
      } catch {
        errEl.textContent = "Network error. Please try again.";
      } finally {
        btn.disabled = false;
        btn.textContent = "Continue";
      }
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export function renderConsentPage(): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Allow access — Stockroom Inventory</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    <h2>Allow access to Stockroom</h2>
    <p class="sub">Let this AI assistant view and manage your company inventory with your role?</p>
    <div class="actions">
      <button id="denyBtn" type="button" class="btn-secondary">Deny</button>
      <button id="allowBtn" type="button" class="btn-primary">Allow Access</button>
    </div>
    <p id="err" class="err" role="alert"></p>
  </div>
  <script>
    const allowBtn = document.getElementById("allowBtn");
    const denyBtn = document.getElementById("denyBtn");
    const errEl = document.getElementById("err");

    async function sendConsent(accept) {
      allowBtn.disabled = true;
      denyBtn.disabled = true;
      errEl.textContent = "";
      try {
        const res = await fetch("/api/auth/oauth2/consent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accept,
            oauth_query: window.location.search.slice(1),
          }),
        });
        const data = await res.json().catch(() => ({}));
        const target = data.redirectURI || data.url;
        if (target) {
          window.location.href = target;
          return;
        }
        errEl.textContent = data.message || data.error_description || JSON.stringify(data) || "Consent failed.";
      } catch {
        errEl.textContent = "Network error. Please try again.";
      } finally {
        allowBtn.disabled = false;
        denyBtn.disabled = false;
      }
    }

    allowBtn.addEventListener("click", () => sendConsent(true));
    denyBtn.addEventListener("click", () => sendConsent(false));
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function esc(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderSelectCompanyPage(
  companies: Array<{ orgId: string; orgName?: string; role: string }>
): Response {
  const buttons = companies
    .map(
      (c) => `
      <button type="button" class="btn-primary company-btn" data-org="${esc(c.orgId)}" style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;">
        <span>${esc(c.orgName ?? "Unnamed company")}</span>
        <span style="font-size:12px;opacity:0.85;text-transform:capitalize;">${esc(c.role)}</span>
      </button>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Choose Company — Stockroom Inventory</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    <h2>Choose a company</h2>
    <p class="sub">Select which workspace to connect to your AI assistant.</p>
    <div id="list">${buttons}</div>
    <p id="err" class="err" role="alert"></p>
  </div>
  <script>
    const qs = window.location.search;
    const errEl = document.getElementById("err");
    document.querySelectorAll(".company-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        errEl.textContent = "";
        const organizationId = btn.getAttribute("data-org");
        const res = await fetch("/api/auth/active-org", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ organizationId }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          errEl.textContent = data.error || "Could not select company.";
          return;
        }
        window.location.href = qs ? "/api/auth/oauth2/authorize" + qs : "/team";
      });
    });
  </script>
</body>
</html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export function renderTeamPage(params: {
  orgName: string;
  role: string;
  members: Array<{ email: string; role: string }>;
  invites: Array<{ id: string; role: string; expiresAt: string }>;
  baseURL: string;
}): Response {
  const canInvite = params.role === "owner" || params.role === "admin";
  const memberRows = params.members
    .map(
      (m) =>
        `<li style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:14px;">
          <span>${esc(m.email)}</span>
          <span style="color:#64748b;text-transform:capitalize;">${esc(m.role)}</span>
        </li>`
    )
    .join("");

  const inviteRows = params.invites
    .map(
      (inv) =>
        `<li style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:13px;">
          <span>Role: <strong>${esc(inv.role)}</strong></span>
          <button type="button" class="copy-btn" data-url="${esc(params.baseURL)}/invite?token=${esc(inv.id)}" style="width:auto;margin:0;padding:4px 10px;font-size:12px;background:#e2e8f0;color:#0f172a;">Copy link</button>
        </li>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Team — ${esc(params.orgName)}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card" style="max-width:460px;">
    <h2>${esc(params.orgName)}</h2>
    <p class="sub">Your role: <strong style="text-transform:capitalize;">${esc(params.role)}</strong></p>

    ${
      canInvite
        ? `<form id="inviteForm" style="margin-bottom:20px;">
            <label for="role">Invite staff as</label>
            <select id="role" style="width:100%;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;">
              <option value="member">Member (check/move stock, raise orders)</option>
              <option value="admin">Admin (approve orders, edit catalog)</option>
            </select>
            <button type="submit" class="btn-primary">Create Invite Link</button>
            <div id="newLinkBox" style="display:none;margin-top:10px;padding:10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;word-break:break-all;">
              <div id="newLinkText" style="margin-bottom:6px;"></div>
              <button type="button" id="copyNewBtn" style="width:auto;margin:0;padding:5px 12px;font-size:12px;background:#0f172a;color:#fff;">Copy Invite Link</button>
            </div>
            <p id="err" class="err" role="alert"></p>
          </form>`
        : `<p class="sub">Only owners and admins can create invite links.</p>`
    }

    <h3 style="font-size:14px;margin:16px 0 6px;">Team Members</h3>
    <ul style="list-style:none;padding:0;margin:0 0 16px;">${memberRows}</ul>

    ${
      canInvite && params.invites.length > 0
        ? `<h3 style="font-size:14px;margin:16px 0 6px;">Pending Invites</h3>
           <ul style="list-style:none;padding:0;margin:0;">${inviteRows}</ul>`
        : ""
    }
  </div>
  <script>
    const form = document.getElementById("inviteForm");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errEl = document.getElementById("err");
        errEl.textContent = "";
        const role = document.getElementById("role").value;
        const res = await fetch("/api/auth/invites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errEl.textContent = data.error || "Could not create invite.";
          return;
        }
        document.getElementById("newLinkText").textContent = data.url;
        document.getElementById("newLinkBox").style.display = "block";
        document.getElementById("copyNewBtn").onclick = () => navigator.clipboard.writeText(data.url);
      });
    }
    document.querySelectorAll(".copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard.writeText(btn.getAttribute("data-url"));
        btn.textContent = "Copied!";
      });
    });
  </script>
</body>
</html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export function renderInvitePage(params: {
  valid: boolean;
  token?: string;
  orgName?: string;
  role?: string;
  signedIn?: boolean;
  error?: string;
}): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Join Company — Stockroom Inventory</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    ${
      !params.valid
        ? `<h2>Invite Unavailable</h2>
           <p class="sub">${esc(params.error ?? "This invite link is invalid or has expired.")}</p>`
        : `<h2>Join ${esc(params.orgName ?? "Company")}</h2>
           <p class="sub">You've been invited as <strong>${esc(params.role ?? "member")}</strong>.</p>
           ${
             params.signedIn
               ? `<button type="button" id="joinBtn" class="btn-primary">Accept &amp; Join</button>
                  <p id="err" class="err" role="alert"></p>`
               : `<form id="form" novalidate>
                    <label for="email">Work Email</label>
                    <input type="email" id="email" placeholder="you@company.com" required />
                    <label for="password">Password</label>
                    <input type="password" id="password" placeholder="At least 8 characters" required minlength="8" />
                    <button type="submit" id="submitBtn" class="btn-primary">Sign in &amp; Join</button>
                    <p id="err" class="err" role="alert"></p>
                  </form>`
           }`
    }
  </div>
  <script>
    const token = ${JSON.stringify(params.token ?? "")};
    const errEl = document.getElementById("err");

    async function acceptInvite() {
      const res = await fetch("/api/auth/invites/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "Could not accept invite.";
        return;
      }
      window.location.href = "/team";
    }

    const joinBtn = document.getElementById("joinBtn");
    if (joinBtn) joinBtn.addEventListener("click", acceptInvite);

    const form = document.getElementById("form");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        errEl.textContent = "";
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;
        let res = await fetch("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        if (!res.ok) {
          res = await fetch("/api/auth/sign-up/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password, name: email.split("@")[0] }),
          });
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          errEl.textContent = data.message || "Authentication failed.";
          return;
        }
        await acceptInvite();
      });
    }
  </script>
</body>
</html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
