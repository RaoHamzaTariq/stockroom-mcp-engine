const SHARED_STYLES = `
  * { box-sizing: border-box; }
  body {
    font-family: system-ui, -apple-system, sans-serif;
    background: #f8fafc;
    color: #0f172a;
    margin: 0;
    display: grid;
    place-items: center;
    min-height: 100vh;
    padding: 16px;
  }
  .card {
    background: #fff;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 28px;
    width: 100%;
    max-width: 410px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
  }
  h2 { margin: 0 0 6px; font-size: 20px; }
  .sub { margin: 0 0 20px; color: #64748b; font-size: 14px; line-height: 1.5; }
  label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
  input {
    width: 100%;
    padding: 10px 12px;
    margin-bottom: 14px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    font-size: 14px;
  }
  input:focus { outline: none; border-color: #0f172a; }
  .actions { display: flex; gap: 10px; }
  button {
    width: 100%;
    padding: 11px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 600;
    font-size: 14px;
  }
  .btn-primary { background: #0f172a; color: #fff; }
  .btn-secondary { background: #e2e8f0; color: #0f172a; }
  button:disabled { opacity: 0.6; cursor: not-allowed; }
  .err { color: #b91c1c; font-size: 13px; margin-top: 12px; min-height: 18px; }
`;

export function renderSignInPage(): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sign In — Stockroom MCP</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    <h2>Stockroom MCP</h2>
    <p class="sub">Sign in or create an account to connect your AI assistant.</p>
    <form id="form" novalidate>
      <label for="email">Work Email</label>
      <input type="email" id="email" placeholder="you@company.com" required />
      <label for="password">Password</label>
      <input type="password" id="password" placeholder="At least 8 characters" required minlength="8" />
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
          errEl.textContent = data.message || "Invalid email or password.";
          return;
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
  <title>Authorize — Stockroom MCP</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="card">
    <h2>Authorize Stockroom MCP</h2>
    <p class="sub">Allow this AI client to access your Stockroom account notes and workspace?</p>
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
