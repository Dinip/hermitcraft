// Runs the API against local R2 and D1 emulation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { onRequest } from "../functions/api/[[path]].js";

const ORIGIN = "http://localhost";
const marker = { group: "bases", world: "world", title: "New base", pos: [10, 20, 64], icon: "cub2.png" };
const background = [];
let proxy, env, visitor, admin;

const call = (path, { cookie, body, method = body === undefined ? "GET" : "POST", origin = ORIGIN, vars } = {}) =>
	onRequest({
		waitUntil: (p) => background.push(p),
		env: { ...env, ...vars },
		request: new Request(`${ORIGIN}/api/${path}`, { method, headers: { ...(cookie && { Cookie: cookie }), ...(method === "POST" && { Origin: origin }) }, body: body === undefined ? undefined : JSON.stringify(body) }),
	});
const signIn = async (as) => (await call(`login/dev?as=${as}`)).headers.getSetCookie().find((c) => c.startsWith("session=")).split(";")[0];
const send = (items, cookie = visitor, season = 10) => call("submissions", { cookie, body: { season, items } });
const pending = async () => (await call("submissions", { cookie: admin })).json();
const file = async () => (await env.BUCKET.get("season10/markers.json")).json();

before(async () => {
	proxy = await getPlatformProxy({ configPath: "wrangler.example.toml", persist: false });
	env = { BUCKET: proxy.env.BUCKET, DB: proxy.env.DB, SESSION_SECRET: "a-long-test-secret", ADMINS: "dev:admin", DEV_LOGIN: "1" };
	for (const sql of readFileSync("schema.sql", "utf8").replace(/--.*/g, "").split(";").filter((s) => s.trim())) await env.DB.prepare(sql).run();
	visitor = await signIn("visitor");
	admin = await signIn("admin");
});
after(() => proxy.dispose());
beforeEach(async () => {
	await env.DB.prepare("DELETE FROM submissions").run();
	await env.BUCKET.put("season10/markers.json", JSON.stringify({ season: 10, groups: [{ id: "bases", name: "Bases" }], markers: [{ id: "m1", ...marker, title: "Old base" }] }));
});

test("a suggestion stays off the map until a maintainer approves it", async () => {
	assert.equal((await send([{ action: "add", marker }])).status, 201);
	assert.equal((await file()).markers.length, 1);
	const [row] = await pending();
	assert.equal((await call(`submissions/${row.id}/approve`, { cookie: admin, body: {} })).status, 200);
	assert.deepEqual((await file()).markers[1], { id: `s${row.id}`, ...marker });
	assert.equal((await call(`submissions/${row.id}/approve`, { cookie: admin, body: {} })).status, 409);
	assert.equal((await pending()).length, 0);
});

test("names only reach the map when people ask, and edits keep earlier names", async () => {
	const add = async (cookie, items, showName) => {
		await call("submissions", { cookie, body: { season: 10, items, showName } });
		const [row] = await pending();
		await call(`submissions/${row.id}/approve`, { cookie: admin, body: {} });
		return (await file()).markers;
	};
	const edit = [{ action: "edit", id: "m1", marker: { ...marker, by: ["forged"] } }];
	assert.equal((await add(visitor, edit))[0].by, undefined);
	assert.deepEqual((await add(visitor, edit, true))[0].by, ["visitor"]);
	assert.deepEqual((await add(admin, edit, false))[0].by, ["visitor"]);
	assert.deepEqual((await add(admin, edit, true))[0].by, ["visitor", "admin"]);
	assert.deepEqual((await add(visitor, [{ action: "add", marker }], true))[1].by, ["visitor"]);
});

test("edits and removals change the right marker, rejections change nothing", async () => {
	await send([{ action: "edit", id: "m1", marker: { ...marker, title: "Renamed" } }, { action: "add", marker }, { action: "delete", id: "m1" }]);
	const [edit, add, remove] = await pending();
	await call(`submissions/${edit.id}/approve`, { cookie: admin, body: {} });
	assert.equal((await file()).markers[0].title, "Renamed");
	await call(`submissions/${add.id}/reject`, { cookie: admin, body: {} });
	assert.equal((await file()).markers.length, 1);
	await call(`submissions/${remove.id}/approve`, { cookie: admin, body: {} });
	assert.equal((await file()).markers.length, 0);
});

test("approvals made at the same moment are all kept", async () => {
	await send([1, 2, 3].map((n) => ({ action: "add", marker: { ...marker, title: `Base ${n}` } })));
	const replies = await Promise.all((await pending()).map((r) => call(`submissions/${r.id}/approve`, { cookie: admin, body: {} })));
	assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
	assert.equal((await file()).markers.length, 4);
});

test("only signed-in people send and only maintainers review", async () => {
	assert.equal((await send([{ action: "add", marker }], null)).status, 401);
	const [body, mac] = visitor.slice("session=".length).split(".");
	const forged = Buffer.from(JSON.stringify({ id: "dev:admin", name: "x", exp: 9e9 })).toString("base64url");
	assert.equal((await send([{ action: "add", marker }], `session=${forged}.${mac}`)).status, 401);
	assert.equal((await send([{ action: "add", marker }], `session=${body}.!!`)).status, 401);
	await send([{ action: "add", marker }]);
	assert.equal((await call("submissions", { cookie: visitor })).status, 403);
	assert.equal((await call("submissions/1/approve", { cookie: visitor, body: {} })).status, 403);
	assert.equal((await call("submissions", { cookie: visitor, body: {}, origin: "https://evil.example" })).status, 403);
	assert.equal((await call("me", { cookie: visitor, vars: { SESSION_SECRET: "" } })).status, 500);
});

test("bad input is refused", async () => {
	for (const bad of [{ title: " " }, { title: "x".repeat(101) }, { pos: [1.5, 0, 64] }, { pos: [4e7, 0, 64] }, { pos: [0, 0, 999] }, { pos: ["1", 0, 64] }, { group: "nope" }, { world: "moon" }, { icon: "https://evil.example/x.png" }, { icon: "../x.png" }])
		assert.equal((await send([{ action: "add", marker: { ...marker, ...bad } }])).status, 400, JSON.stringify(bad));
	assert.equal((await send([{ action: "edit", id: "gone", marker }])).status, 409);
	assert.equal((await send([{ action: "add", marker }], visitor, 99)).status, 404);
	assert.equal((await send([])).status, 400);
	assert.equal((await pending()).length, 0);
});

test("one person can only have 20 waiting, and blocking clears and stops them", async () => {
	const items = (n) => Array.from({ length: n }, () => ({ action: "add", marker }));
	assert.equal((await send(items(20))).status, 201);
	assert.equal((await send(items(1))).status, 429);
	const [row] = await pending();
	await call(`submissions/${row.id}/block`, { cookie: admin, body: {} });
	assert.equal((await pending()).length, 0);
	assert.equal((await send(items(1))).status, 403);
	assert.equal((await send(items(1), admin)).status, 201);
});

test("sign-in goes through the provider and returns to this site only", async (t) => {
	const vars = { DISCORD_CLIENT_ID: "id", DISCORD_CLIENT_SECRET: "secret" };
	const start = async (to) => {
		const res = await call(`login/discord?to=${encodeURIComponent(to)}`, { vars });
		return { state: new URL(res.headers.get("Location")).searchParams.get("state"), cookie: res.headers.getSetCookie()[0].split(";")[0] };
	};
	t.mock.method(globalThis, "fetch", async (url) => Response.json(String(url).includes("token") ? { access_token: "t" } : { id: "42", username: "someone" }));
	const ok = await start("/season3#a/0/1");
	const done = await call(`callback/discord?code=c&state=${ok.state}`, { cookie: ok.cookie, vars });
	assert.equal(done.headers.get("Location"), "/season3#a/0/1");
	const session = done.headers.getSetCookie().find((c) => c.startsWith("session="));
	assert.match(session, /HttpOnly/);
	const me = async (vars) => (await call("me", { cookie: session.split(";")[0], vars })).json();
	assert.deepEqual(await me(), { id: "discord:42", name: "someone", admin: false, pending: 0 });
	assert.equal((await me({ ADMINS: "github:42" })).admin, false);
	assert.equal((await me({ ADMINS: "github:1, discord:42" })).admin, true);
	assert.equal((await call(`callback/discord?code=c&state=wrong`, { cookie: ok.cookie, vars })).status, 400);
	assert.equal((await call("submissions", { cookie: ok.cookie.replace("oauth=", "session="), vars, body: {} })).status, 401);
	for (const to of ["https://evil.example/x", "//evil.example/x", "/\\evil.example"]) {
		const s = await start(to), res = await call(`callback/discord?code=c&state=${s.state}`, { cookie: s.cookie, vars });
		assert.ok(new URL(res.headers.get("Location"), ORIGIN).origin === ORIGIN, to);
	}
	const cancelled = await start("/season3");
	assert.equal((await call(`callback/discord?error=access_denied&state=${cancelled.state}`, { cookie: cancelled.cookie, vars })).headers.get("Location"), "/season3?signin=failed");
	assert.equal((await call("login/dev", { vars: { DEV_LOGIN: undefined } })).status, 404);
});

test("new suggestions are announced on Discord, and a broken webhook loses nothing", async (t) => {
	const vars = { DISCORD_WEBHOOK: "https://discord.test/hook" }, sent = [];
	const items = [{ action: "add", marker: { ...marker, title: "@everyone [free](https://evil.example)" } }, { action: "delete", id: "m1" }];
	t.mock.method(globalThis, "fetch", async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); });
	assert.equal((await call("submissions", { cookie: visitor, body: { season: 10, items }, vars })).status, 201);
	await Promise.all(background);
	assert.equal(sent.length, 1);
	assert.deepEqual(sent[0].allowed_mentions, { parse: [] });
	assert.equal(sent[0].embeds[0].url, `${ORIGIN}/season10?review`);
	assert.ok(!sent[0].embeds[0].description.includes("[free]("));
	assert.match(sent[0].embeds[0].description, /Remove: Old base/);
	assert.match(sent[0].embeds[0].description, /From visitor \(test account\)$/);
	t.mock.method(globalThis, "fetch", async () => { throw new Error("down"); });
	t.mock.method(console, "error", () => {});
	assert.equal((await call("submissions", { cookie: visitor, body: { season: 10, items }, vars })).status, 201);
	await Promise.all(background);
	assert.equal((await pending()).length, 4);
});
