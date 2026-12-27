// Sign-in, suggestions and approvals. Bindings: BUCKET (R2), DB (D1). Secrets: see .dev.vars.example.

const MAX_PENDING = 20; // per person
const SESSION_DAYS = 30;
const WORLDS = ["world", "nether", "end"];

const PROVIDERS = {
	discord: {
		authorize: "https://discord.com/oauth2/authorize",
		token: "https://discord.com/api/oauth2/token",
		user: "https://discord.com/api/users/@me",
		scope: "identify",
		name: (u) => u.username,
	},
	github: {
		authorize: "https://github.com/login/oauth/authorize",
		token: "https://github.com/login/oauth/access_token",
		user: "https://api.github.com/user",
		scope: "",
		name: (u) => u.login,
	},
};

class Problem extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

/* ---------- Signed cookies: nothing about a session is stored on the server ---------- */

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const bytes = (s) => new TextEncoder().encode(s);

function key(env) {
	if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new Problem(500, "SESSION_SECRET is not set");
	return crypto.subtle.importKey("raw", bytes(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// The cookie name is part of the signature, so one kind of cookie cannot stand in for another.
async function seal(env, name, data, seconds) {
	const body = b64(bytes(JSON.stringify({ ...data, exp: Date.now() / 1000 + seconds })));
	const mac = await crypto.subtle.sign("HMAC", await key(env), bytes(`${name}.${body}`));
	return `${body}.${b64(new Uint8Array(mac))}`;
}

async function unseal(env, request, name) {
	const raw = request.headers.get("Cookie")?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
	const [body, mac] = raw?.split(".") || [];
	if (!body || !mac) return null;
	try {
		if (!(await crypto.subtle.verify("HMAC", await key(env), unb64(mac), bytes(`${name}.${body}`)))) return null;
		const data = JSON.parse(new TextDecoder().decode(unb64(body)));
		return data.exp > Date.now() / 1000 ? data : null;
	} catch (e) {
		if (e instanceof Problem) throw e;
		return null;
	}
}

const cookie = (url, name, value, seconds, readable = false) =>
	`${name}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}${readable ? "" : "; HttpOnly"}`;

const isAdmin = (env, user) => (env.ADMINS || "").split(",").map((s) => s.trim()).includes(user.id);

async function requireUser({ env, request }) {
	const user = await unseal(env, request, "session");
	if (!user) throw new Problem(401, "Sign in first.");
	return user;
}

async function requireAdmin(ctx) {
	const user = await requireUser(ctx);
	if (!isAdmin(ctx.env, user)) throw new Problem(403, "Only maintainers can do that.");
	return user;
}

/* ---------- Sign-in ---------- */

// Only ever send people back to a page on this site.
function returnPath(url, to) {
	try {
		const target = new URL(to || "/", url.origin);
		if (target.origin === url.origin) return target.pathname + target.search + target.hash;
	} catch {}
	return "/";
}

function redirect(location, cookies = []) {
	const res = new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
	for (const c of cookies) res.headers.append("Set-Cookie", c);
	return res;
}

const signedIn = async (env, url, user, to) => redirect(to, [
	cookie(url, "session", await seal(env, "session", user, SESSION_DAYS * 86400), SESSION_DAYS * 86400),
	cookie(url, "signed_in", "1", SESSION_DAYS * 86400, true), // tells the page it is worth calling /api/me
	cookie(url, "oauth", "", 0),
]);

async function login({ env, url }, id) {
	const to = returnPath(url, url.searchParams.get("to"));
	if (id === "dev") {
		if (env.DEV_LOGIN !== "1" || url.protocol !== "http:") throw new Problem(404, "Not found");
		const name = url.searchParams.get("as") === "admin" ? "admin" : "visitor";
		return signedIn(env, url, { id: `dev:${name}`, name }, to);
	}
	const p = PROVIDERS[id], clientId = env[`${id.toUpperCase()}_CLIENT_ID`];
	if (!p || !clientId) throw new Problem(404, "This sign-in is not set up.");
	const state = b64(crypto.getRandomValues(new Uint8Array(16)));
	const query = new URLSearchParams({ client_id: clientId, redirect_uri: `${url.origin}/api/callback/${id}`, response_type: "code", scope: p.scope, state });
	return redirect(`${p.authorize}?${query}`, [cookie(url, "oauth", await seal(env, "oauth", { id, state, to }, 600), 600)]);
}

async function callback({ env, request, url }, id) {
	const p = PROVIDERS[id], saved = await unseal(env, request, "oauth");
	if (!p || !saved || saved.id !== id || saved.state !== url.searchParams.get("state")) throw new Problem(400, "This sign-in link expired. Go back to the map and try again.");
	const back = new URL(saved.to, url.origin);
	const failed = () => { back.searchParams.set("signin", "failed"); return redirect(back.pathname + back.search + back.hash, [cookie(url, "oauth", "", 0)]); };
	const code = url.searchParams.get("code");
	if (!code) return failed(); // pressed Cancel
	const name = id.toUpperCase();
	const token = await fetch(p.token, {
		method: "POST",
		headers: { Accept: "application/json" },
		body: new URLSearchParams({ client_id: env[`${name}_CLIENT_ID`], client_secret: env[`${name}_CLIENT_SECRET`], grant_type: "authorization_code", code, redirect_uri: `${url.origin}/api/callback/${id}` }),
	}).then((r) => r.json()).catch(() => ({}));
	if (!token.access_token) return failed();
	const res = await fetch(p.user, { headers: { Authorization: `Bearer ${token.access_token}`, "User-Agent": "hermitcraft-maps" } });
	const user = res.ok && (await res.json());
	if (!user?.id) return failed();
	return signedIn(env, url, { id: `${id}:${user.id}`, name: p.name(user) }, saved.to);
}

function logout({ url }) {
	const res = json({});
	for (const name of ["session", "signed_in"]) res.headers.append("Set-Cookie", cookie(url, name, "", 0));
	return res;
}

async function me({ env, request }) {
	const user = await unseal(env, request, "session");
	if (!user) return json(null);
	const admin = isAdmin(env, user);
	const pending = admin ? await env.DB.prepare("SELECT count(*) AS n FROM submissions WHERE status = 'pending'").first("n") : 0;
	return json({ id: user.id, name: user.name, admin, pending });
}

/* ---------- Marker files ---------- */

const fileKey = (season) => `season${season}/markers.json`;

async function readSeason(env, season) {
	const object = Number.isInteger(season) && season > 0 && (await env.BUCKET.get(fileKey(season)));
	if (!object) throw new Problem(404, "That season has no marker file.");
	return { data: await object.json(), etag: object.etag };
}

// Local use only: the live map reads the bucket through its own domain.
async function markerFile({ env }, name) {
	const { data } = await readSeason(env, Number(name.match(/^season(\d+)\.json$/)?.[1]));
	return json(data, 200, { "Cache-Control": "public, max-age=60" });
}

// "by" lists everyone who asked to be named, so fixing a typo does not erase the first person.
const credit = (marker, by, old) => {
	const names = [...new Set([...(old?.by || []), ...(by ? [by] : [])])];
	return names.length ? { ...marker, by: names } : marker;
};

function applyChange(data, { action, id, marker, by }, submissionId) {
	const i = data.markers.findIndex((m) => m.id === id);
	if (action === "delete") {
		if (i >= 0) data.markers.splice(i, 1);
	} else if (action === "edit") {
		if (i < 0) throw new Problem(409, "That marker no longer exists. Reject this suggestion.");
		data.markers[i] = { id, ...credit(marker, by, data.markers[i]) };
	} else {
		// The id comes from the submission, so approving twice cannot add it twice.
		const added = { id: `s${submissionId}`, ...credit(marker, by) }, at = data.markers.findIndex((m) => m.id === added.id);
		at < 0 ? data.markers.push(added) : (data.markers[at] = added);
	}
}

async function changeSeason(env, season, change, submissionId) {
	for (let attempt = 0; attempt < 5; attempt++) {
		const { data, etag } = await readSeason(env, season);
		applyChange(data, change, submissionId);
		data.updated = new Date().toISOString();
		// Only writes if nobody changed the file since we read it.
		const saved = await env.BUCKET.put(fileKey(season), JSON.stringify(data, null, "\t"), {
			onlyIf: { etagMatches: etag },
			httpMetadata: { contentType: "application/json", cacheControl: "public, max-age=60" },
		});
		if (saved) return data;
	}
	throw new Problem(503, "The marker file is busy. Try again.");
}

/* ---------- Suggestions ---------- */

function checkChange(item, data) {
	const { action, id } = item || {};
	if (!["add", "edit", "delete"].includes(action)) throw new Problem(400, "Unknown change.");
	if (action !== "add" && !data.markers.some((m) => m.id === id)) throw new Problem(409, "That marker no longer exists. Reload the map.");
	if (action === "delete") return { action, id };
	const m = item.marker || {};
	const title = typeof m.title === "string" ? m.title.trim() : "";
	const [x, z, y] = Array.isArray(m.pos) ? m.pos : [];
	if (!title || title.length > 100) throw new Problem(400, "Names need 1 to 100 characters.");
	if (![x, z, y].every(Number.isInteger) || Math.abs(x) > 3e7 || Math.abs(z) > 3e7 || y < -64 || y > 320) throw new Problem(400, "Those coordinates are outside the world.");
	if (!WORLDS.includes(m.world) || !data.groups.some((g) => g.id === m.group)) throw new Problem(400, "Unknown world or category.");
	if (!/^[\w-]{1,60}\.png$/.test(m.icon)) throw new Problem(400, "Unknown icon.");
	const marker = { group: m.group, world: m.world, title, pos: [x, z, y], icon: m.icon };
	return action === "edit" ? { action, id, marker } : { action, marker };
}

// Titles and names come from strangers, so keep Discord from treating them as links or formatting.
const plain = (s) => s.replace(/[\\*_~`|>#[\]()<@:-]/g, "\\$&");

async function notify({ env, url }, user, season, changes, data) {
	const verbs = { add: "New", edit: "Change", delete: "Remove" };
	const lines = changes.map((c) => `${verbs[c.action]}: ${plain((c.marker || data.markers.find((m) => m.id === c.id)).title)}`);
	const platform = { discord: "Discord", github: "GitHub", dev: "test account" }[user.id.split(":")[0]];
	const res = await fetch(env.DISCORD_WEBHOOK, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			embeds: [{ title: `Season ${season}: ${changes.length} to review`, url: `${url.origin}/season${season}?review`, description: `${lines.join("\n")}\n\nFrom ${plain(user.name)} (${platform})` }],
			allowed_mentions: { parse: [] },
		}),
	});
	if (!res.ok) console.error(`Discord webhook: ${res.status}`);
}

async function submit(ctx) {
	const user = await requireUser(ctx), { env } = ctx;
	const { season, items, showName } = await ctx.request.json().catch(() => ({}));
	if (!Array.isArray(items) || !items.length || items.length > MAX_PENDING) throw new Problem(400, `Send 1 to ${MAX_PENDING} changes at a time.`);
	const { data } = await readSeason(env, season);
	const changes = items.map((item) => checkChange(item, data)).map((c) => (showName === true && c.marker ? { ...c, by: user.name } : c));
	const { blocked, pending } = await env.DB.prepare("SELECT sum(status = 'blocked') AS blocked, sum(status = 'pending') AS pending FROM submissions WHERE user_id = ?").bind(user.id).first();
	if (blocked) throw new Problem(403, "This account cannot send suggestions.");
	if (pending + changes.length > MAX_PENDING) throw new Problem(429, `You have ${pending} suggestions waiting. The limit is ${MAX_PENDING}, so wait until some are reviewed.`);
	const insert = env.DB.prepare("INSERT INTO submissions (season, change, user_id, user_name) VALUES (?, ?, ?, ?)");
	await env.DB.batch(changes.map((c) => insert.bind(season, JSON.stringify(c), user.id, user.name)));
	// In the background: the suggestion is saved even if Discord is down.
	if (env.DISCORD_WEBHOOK) ctx.waitUntil(notify(ctx, user, season, changes, data).catch(console.error));
	return json({ sent: changes.length }, 201);
}

async function queue(ctx) {
	await requireAdmin(ctx);
	const { results } = await ctx.env.DB.prepare("SELECT id, season, change, user_id, user_name, created FROM submissions WHERE status = 'pending' ORDER BY id LIMIT 200").all();
	return json(results.map((r) => ({ ...r, change: JSON.parse(r.change) })));
}

async function review(ctx, id, verdict) {
	await requireAdmin(ctx);
	const { env } = ctx;
	const row = await env.DB.prepare("SELECT * FROM submissions WHERE id = ? AND status = 'pending'").bind(Number(id)).first();
	if (!row) throw new Problem(409, "Someone already reviewed this.");
	if (verdict === "approve") {
		// File first: if marking the row fails, approving again is harmless.
		const data = await changeSeason(env, row.season, JSON.parse(row.change), row.id);
		await env.DB.prepare("UPDATE submissions SET status = 'approved' WHERE id = ?").bind(row.id).run();
		return json(data);
	}
	if (verdict === "reject") await env.DB.prepare("UPDATE submissions SET status = 'rejected' WHERE id = ?").bind(row.id).run();
	else if (verdict === "block") await env.DB.prepare("UPDATE submissions SET status = 'blocked' WHERE user_id = ? AND status = 'pending'").bind(row.user_id).run();
	else throw new Problem(404, "Not found");
	return json({});
}

/* ---------- Routes ---------- */

async function route(ctx) {
	const { request, url } = ctx;
	const [name, ...rest] = url.pathname.replace(/^\/api\/|\/$/g, "").split("/");
	if (request.method === "GET") {
		if (name === "me") return me(ctx);
		if (name === "login" && rest.length === 1) return login(ctx, rest[0]);
		if (name === "callback" && rest.length === 1) return callback(ctx, rest[0]);
		if (name === "submissions" && !rest.length) return queue(ctx);
		if (name === "markers" && rest.length === 1) return markerFile(ctx, rest[0]);
	}
	if (request.method === "POST") {
		// Browsers always send Origin on POST, so this stops other sites acting for a signed-in user.
		if (request.headers.get("Origin") !== url.origin) throw new Problem(403, "Wrong origin.");
		if (name === "logout") return logout(ctx);
		if (name === "submissions" && !rest.length) return submit(ctx);
		if (name === "submissions" && rest.length === 2) return review(ctx, ...rest);
	}
	throw new Problem(404, "Not found");
}

export async function onRequest({ request, env, waitUntil }) {
	try {
		return await route({ request, env, waitUntil, url: new URL(request.url) });
	} catch (e) {
		if (e instanceof Problem) return json({ error: e.message }, e.status);
		console.error(e);
		return json({ error: "Something went wrong. Try again." }, 500);
	}
}
