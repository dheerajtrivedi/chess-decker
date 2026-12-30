// Serves the built site (dist/) to logged-in users only.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { createApi } from "./api.js";

const { AUTH_USERNAME, AUTH_PASSWORD, SESSION_SECRET, NODE_ENV, PORT = 3000 } = process.env;
if (!AUTH_USERNAME || !AUTH_PASSWORD || !SESSION_SECRET) {
  console.error("AUTH_USERNAME, AUTH_PASSWORD and SESSION_SECRET must all be set.");
  process.exit(1);
}

let api;
try {
  api = createApi(process.env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const DIST = path.resolve(import.meta.dirname, "../dist");
const LOGIN_PAGE = fs.readFileSync(path.join(import.meta.dirname, "login.html"), "utf8");
const COOKIE = "session";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  secure: NODE_ENV !== "development",
  path: "/",
};

const hmac = (key, value) => crypto.createHmac("sha256", key).update(value).digest();
const safeEqual = (a, b) =>
  crypto.timingSafeEqual(hmac(SESSION_SECRET, a), hmac(SESSION_SECRET, b));

// Derived from the credentials too, so changing the password ends every session.
const SESSION_KEY = hmac(SESSION_SECRET, JSON.stringify([AUTH_USERNAME, AUTH_PASSWORD]));

function createSession() {
  const expires = String(Date.now() + SESSION_MS);
  return `${expires}.${hmac(SESSION_KEY, expires).toString("hex")}`;
}

function isLoggedIn(req) {
  const cookie = (req.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  if (!cookie) return false;
  const [expires, signature = ""] = cookie.slice(COOKIE.length + 1).split(".");
  return (
    safeEqual(signature, hmac(SESSION_KEY, expires).toString("hex")) &&
    Number(expires) > Date.now()
  );
}

// Failed logins are counted for the whole site, not per IP: there is only one
// account, and IPs reported by proxies can be forged.
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
let failures = [];

function sendLogin(res, status, error = "") {
  res.status(status).type("html").send(LOGIN_PAGE.replace("{{error}}", error));
}

const app = express();
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.set({
    // "private" stops shared caches (e.g. a CDN) serving pages to logged-out visitors
    "Cache-Control": "private, no-cache",
    "Content-Security-Policy": "frame-ancestors 'none'",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  next();
});

app.get("/healthz", (req, res) => res.send("ok"));

app.get("/login", (req, res) => {
  if (isLoggedIn(req)) return res.redirect("/");
  sendLogin(res, 200);
});

app.post("/login", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
  const now = Date.now();
  failures = failures.filter((time) => now - time < FAILURE_WINDOW_MS);
  if (failures.length >= MAX_FAILURES) {
    return sendLogin(res, 429, "Too many failed attempts. Try again in 15 minutes.");
  }

  const { username, password } = req.body ?? {};
  const usernameOk = safeEqual(String(username ?? "").trim(), AUTH_USERNAME);
  const passwordOk = safeEqual(String(password ?? ""), AUTH_PASSWORD);
  if (!usernameOk || !passwordOk) {
    failures.push(now);
    return sendLogin(res, 401, "Incorrect username or password.");
  }

  res.cookie(COOKIE, createSession(), { ...COOKIE_OPTIONS, maxAge: SESSION_MS });
  res.redirect(303, "/");
});

// Everything below this line requires a login.
app.use((req, res, next) => {
  if (isLoggedIn(req)) return next();
  if (req.path === "/" || req.path.endsWith(".html")) return res.redirect("/login");
  res.status(401).send("Login required");
});

app.use("/api", api);

app.use(
  express.static(DIST, {
    cacheControl: false,
    setHeaders(res, filePath) {
      // Vite puts a content hash in these file names, so they never change
      if (filePath.startsWith(path.join(DIST, "assets"))) {
        res.set("Cache-Control", "private, max-age=31536000, immutable");
      }
    },
  })
);

app.listen(PORT, () => console.log(`Listening on port ${PORT}`));
