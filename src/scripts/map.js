// The map page. CONFIG (public/configs/seasonN.js) is a global.
import L from "leaflet";

const SEASON = Number(document.body.dataset.season);
const HERMITS = { bdubs: "Bdubs", beef: "Beef", biffa: "Biffa", cleo: "Cleo", cub: "Cub", doc: "Doc", etho: "Etho", false: "False", gemini: "Gem", grian: "Grian", hypno: "Hypno", ijevin: "Jevin", impulse: "Impulse", iskall: "Iskall", jessassin: "Jessassin", joe: "Joe", joel: "Joel", keralis: "Keralis", mumbo: "Mumbo", pearl: "Pearl", python: "Python", rendog: "Ren", scar: "Scar", skizz: "Skizz", stress: "Stress", tango: "Tango", tfc: "TFC", topmass: "Topmass", wels: "Wels", xb: "xB", xisuma: "Xisuma", zedaph: "Zedaph", zueljin: "Zueljin" };
const WORLDS = { world: "Overworld", nether: "Nether", end: "End" };
const BLOCK = 12; // pixels per block at max zoom, in both renders
const SEA = 64;
const MAX_DRAFTS = 20; // same limit as the API

// Isometric tiles are drawn at a constant offset from Mapcrafter's own formula. Measured in
// pixels at max zoom by matching coastlines between the 3D and top-down tiles of each season.
const ISO_SHIFT = SEASON >= 9 ? [1128, 740] : [0, -12];

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const face = (icon) => `<img src="/icons/${esc(icon)}" alt="" loading="lazy" decoding="async">`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let view, tiles;
let groups = [], updated = "", placed = []; // the season's marker file
let markers = []; // what the map shows: placed, with drafts or the suggestion under review on top
let drafts = [], fixing = null; // unsent changes, and the marker "Suggest a fix" was pressed on
let selected = null, query = "", hermit = null, browsing = false, loadError = false;
// 0 browsing, 1 find the spot, 2 describe it, 3 ready to send, 4 sent, 5 reviewing (maintainers)
let step = 0;
let spot = null, cursor = null;
let showName = false, me = null, queue = [], problem = "", busy = false;
const hidden = new Set();

/* ---------- Coordinates ---------- */

const conf = (name = view) => CONFIG.maps[name];
const isIso = (c) => c.renderView === "isometric";

// Pixel position of block (0, 0) at max zoom, before the isometric height term.
function origin(c) {
	const [ox, oy] = CONFIG.tileSetGroups[c.tileSetGroup].tileOffsets[0];
	const mid = (c.tileSize[0] * 2 ** c.maxZoom) / 2;
	const [sx, sy] = isIso(c) ? [ISO_SHIFT[0] - 16 * BLOCK, ISO_SHIFT[1]] : [0, 0];
	return [mid - ox * c.tileSize[0] + sx, mid - oy * c.tileSize[0] + sy];
}

function toLatLng([x, z, y = SEA], c = conf()) {
	const [ox, oy] = origin(c);
	const p = isIso(c)
		? [ox + BLOCK * (x + z), oy + (BLOCK / 2) * (z - x) + BLOCK * (256 - y)]
		: [ox + BLOCK * x, oy + BLOCK * z];
	return map.unproject(p, c.maxZoom);
}

// The 3D view is a projection, so the caller has to say which height the point is at.
function toBlock(latlng, y = SEA, c = conf()) {
	const p = map.project(latlng, c.maxZoom).subtract(origin(c));
	if (!isIso(c)) return [Math.round(p.x / BLOCK), Math.round(p.y / BLOCK), y];
	const sum = p.x / BLOCK, diff = (p.y - BLOCK * (256 - y)) / (BLOCK / 2);
	return [Math.round((sum - diff) / 2), Math.round((sum + diff) / 2), y];
}

/* ---------- Map ---------- */

const Tiles = L.TileLayer.extend({
	getTileUrl({ x, y, z }) {
		if (x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return L.Util.emptyImageUrl;
		let path = "";
		for (let i = z - 1; i >= 0; i--) path += `/${((x >> i) & 1) + 2 * ((y >> i) & 1) + 1}`;
		return `${CONFIG.tilesURL}/season${SEASON}/${this.options.map}/tl${path || "/base"}.${this.options.format}`;
	},
});

const map = L.map("map", { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0.5, wheelPxPerZoomLevel: 90 }).setView([0, 0], 0);
const pins = L.layerGroup().addTo(map);
// The padding keeps the arrow whole while the map is dragged; Leaflet only redraws its edges afterwards.
const arrow = L.polyline([], { className: "arrow", interactive: false, renderer: L.svg({ padding: 1 }) }).addTo(map);

const isEmptyMap = (c) => c.name.includes("Empty");
const mapsOf = (world) => CONFIG.mapsOrder.filter((k) => conf(k).world === world);
const worlds = [...new Set(CONFIG.mapsOrder.map((k) => conf(k).world))];
// Same world seen the other way, staying on the empty map if that is what is open.
function counterpart(renderView) {
	const all = mapsOf(conf().world).filter((k) => conf(k).renderView === renderView);
	return all.find((k) => isEmptyMap(conf(k)) === isEmptyMap(conf())) || all[0];
}

// A blurred picture of the season covers the map until its tiles are in.
const unveil = () => $("#veil").classList.add("gone");
setTimeout(unveil, 4000);

function setMap(name, at, zoom) {
	const old = view && conf(), c = conf(name), changed = name !== view;
	if (!at && old?.world === c.world) {
		at = toBlock(map.getCenter());
		zoom = map.getZoom() - old.maxZoom + c.maxZoom; // same blocks per pixel
	}
	view = name;
	tiles?.remove();
	map.setMinZoom(0).setMaxZoom(c.maxZoom);
	map.setView(toLatLng(at || c.defaultView || [0, 0, SEA], c), Math.min(zoom ?? c.defaultZoom, c.maxZoom), { animate: false });
	map.setMinZoom(Math.max(0, c.maxZoom - 7));
	tiles = new Tiles("", { tileSize: L.point(...c.tileSize), maxZoom: c.maxZoom, noWrap: true, map: name, format: c.imageFormat }).addTo(map).once("load", unveil);
	if (selected?.world !== c.world) selected = null;
	if (changed) window.plausible?.("map-selection", { props: { name, season: String(SEASON) } });
	update();
	writeHash();
}

function flyTo(pos, centre = false) {
	const z = Math.max(map.getZoom(), conf().maxZoom - 3);
	// Aim beside (desktop) or above (phone) the place card so it never covers the marker.
	const p = map.project(toLatLng(pos), z).add(centre ? [0, 0] : phone.matches ? [0, 60] : step === 5 ? [0, 60] : [170, -30]);
	map.setView(map.unproject(p, z), z, { animate: !matchMedia("(prefers-reduced-motion: reduce)").matches });
}

/* ---------- Shareable position: #map/rotation/zoom/x/z/y ---------- */

function writeHash() {
	const [x, z, y] = toBlock(map.getCenter());
	history.replaceState(null, "", `#${view}/0/${map.getZoom()}/${x}/${z}/${y}`);
}

function readHash() {
	const [name, , ...rest] = location.hash.slice(1).split("/");
	const [zoom, x, z, y] = rest.map(Number);
	if (!Object.hasOwn(CONFIG.maps, name) || rest.length !== 4 || rest.some((n) => !Number.isFinite(Number(n)))) return false;
	setMap(name, [x, z, y], zoom);
	return true;
}

/* ---------- Markers ---------- */

const matches = (m) =>
	m.world === conf().world && (m.draft || (!hidden.has(m.group) && (!hermit || m.hermits.includes(hermit)) &&
	`${m.title} ${m.hermits.map((h) => HERMITS[h]).join(" ")} ${m.groupName}`.toLowerCase().includes(query.trim().toLowerCase())));

const hermitsIn = (icon) => icon.replace(/2?\.png$/, "").split("-").filter((h) => Object.hasOwn(HERMITS, h));
const hydrate = (m) => ({ ...m, hermits: hermitsIn(m.icon), groupName: groups.find((g) => g.id === m.group)?.name || m.group });

function readSeason(data) {
	({ groups, updated } = data);
	placed = data.markers.map(hydrate);
	compose();
}

function compose() {
	const changes = step === 5 && queue[0] ? [queue[0].change] : drafts;
	const replaced = new Set(changes.filter((c) => step !== 5 || c.action === "edit").map((c) => c.id));
	markers = [...placed.filter((m) => !replaced.has(m.id)), ...changes.filter((c) => c.marker).map((c) => ({ ...hydrate(c.marker), id: c.id, draft: true }))];
	if (selected) selected = markers.find((m) => m === selected) || null;
}

async function api(path, body) {
	const res = await fetch(`/api/${path}`, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
	const data = await res?.json().catch(() => null);
	if (!res?.ok) {
		if (res?.status === 401) me = null;
		throw new Error(data?.error || "Could not reach the server. Try again.");
	}
	return data;
}

// Runs one request at a time and shows its error in the open panel.
async function attempt(work) {
	if (busy) return;
	busy = true;
	problem = "";
	update();
	try {
		await work();
	} catch (e) {
		problem = e.message;
	}
	busy = false;
	update();
}

// ponytail: O(n²) grouping, fine for the ~260 markers of the largest season.
function drawPins() {
	pins.clearLayers();
	const z = map.getZoom(), solo = z >= map.getMaxZoom() - 1, stacks = [], active = fixing || selected;
	for (const m of markers.filter(matches)) {
		const p = map.project(toLatLng(m.pos), z);
		const near = !solo && m !== active && stacks.find((s) => s.items[0] !== active && s.p.distanceTo(p) < 34);
		near ? near.items.push(m) : stacks.push({ p, items: [m] });
	}
	for (const { items } of stacks) {
		const [m] = items, many = items.length > 1, on = m === active;
		const label = many ? `${items.length} places, zoom in` : m.title;
		const html = `<span class="pin${many ? " many" : ""}${on ? " on" : ""}${m.draft ? " draft" : ""}">${many ? `<b>${items.length}</b>` : face(m.icon)}</span>`;
		L.marker(toLatLng(m.pos), { icon: L.divIcon({ className: "pinwrap", html, iconSize: [36, 36] }), title: label, alt: label, zIndexOffset: on ? 1e4 : 0 })
			.on("click", () => (many ? openStack(items) : step === 0 && select(m)))
			.addTo(pins);
	}
}

function openStack(items) {
	const bounds = L.latLngBounds(items.map((m) => toLatLng(m.pos)));
	map.fitBounds(bounds.pad(0.3), { maxZoom: Math.min(map.getMaxZoom(), Math.max(map.getZoom() + 1, conf().maxZoom - 3)) });
}

function select(m) {
	selected = m;
	browsing = false;
	update();
	if (m) flyTo(m.pos);
}

/* ---------- Adding markers ---------- */

const hermitIcon = (id) => (SEASON >= 10 && ["bdubs", "cub"].includes(id) ? `${id}2.png` : `${id}.png`);

function startAdding(fix = null) {
	selected = null;
	browsing = false;
	spot = null;
	fixing = fix;
	step = 1;
	// A click in 3D cannot tell height from distance, so spots are picked from above.
	if (isIso(conf())) setMap(counterpart("topdown"));
	if (fix) flyTo(fix.pos, true);
	update();
}

function stopAdding() {
	spot = fixing = null;
	step = drafts.length ? 3 : 0;
	update();
}

function addDraft(change) {
	drafts = [...drafts.filter((d) => !change.id || d.id !== change.id), change];
	spot = fixing = null;
	problem = "";
	step = 3;
	compose();
	selected = markers.at(-1)?.draft ? markers.at(-1) : null;
	update();
}

function saveDraft(form) {
	const f = new FormData(form), title = f.get("title").trim(), id = f.get("hermit");
	if (!title) return;
	const icon = id === "keep" ? fixing.icon : id ? hermitIcon(id) : "poi.png";
	const marker = { group: f.get("group"), world: conf().world, title, pos: [...spot, Number(f.get("y"))], icon };
	addDraft(fixing ? { action: "edit", id: fixing.id, marker } : { action: "add", marker });
}

function finish() {
	drafts = [];
	selected = null;
	problem = "";
	step = 0;
	compose();
	update();
}

const sendDrafts = () => attempt(async () => {
	await api("submissions", { season: SEASON, items: drafts, showName });
	if (me?.admin) me.pending += drafts.length;
	step = 4;
});

// Signing in leaves the page, so unsent markers wait in this tab's storage.
const STASH = `drafts-${SEASON}`;
let leaving = false;
function signIn(provider) {
	sessionStorage.setItem(STASH, JSON.stringify(drafts));
	leaving = true;
	location.href = `/api/login/${provider}?${provider === "dev" ? "as=visitor&" : ""}to=${encodeURIComponent(location.pathname + location.hash)}`;
}

function restoreDrafts() {
	try {
		drafts = JSON.parse(sessionStorage.getItem(STASH)) || [];
	} catch {}
	sessionStorage.removeItem(STASH);
	if (!drafts.length) return;
	step = 3;
	const params = new URLSearchParams(location.search);
	if (params.has("signin")) {
		problem = "Sign-in did not finish. Try again.";
		history.replaceState(null, "", location.pathname + location.hash);
	}
	compose();
	selected = markers.find((m) => m.draft) || null;
}

/* ---------- Reviewing (maintainers) ---------- */

let otherSeasons = [];
const openReview = () => attempt(async () => {
	const all = await api("submissions");
	me.pending = all.length;
	queue = all.filter((s) => s.season === SEASON);
	otherSeasons = [...new Set(all.map((s) => s.season))].filter((n) => n !== SEASON).sort((a, b) => b - a);
	step = 5;
	showSuggestion();
});

function showSuggestion() {
	compose();
	selected = null;
	if (!queue[0]) return;
	const { change } = queue[0];
	const m = change.marker ? markers.at(-1) : placed.find((m) => m.id === change.id);
	if (!m) return;
	if (m.world !== conf().world) setMap(mapsOf(m.world)[0]);
	selected = m;
	flyTo(m.pos);
}

const review = (verdict) => attempt(async () => {
	const { id, user_id } = queue[0];
	const data = await api(`submissions/${id}/${verdict}`, {});
	const before = queue.length;
	queue = queue.filter((s) => (verdict === "block" ? s.user_id !== user_id : s.id !== id));
	me.pending -= before - queue.length;
	if (verdict === "approve") readSeason(data);
	showSuggestion();
});

/* ---------- Interface ---------- */

const toggle = (act, on, label) => `<button aria-pressed="${on}" data-act="${act}">${label}</button>`;

const layerName = (c) => (isEmptyMap(c) ? "Empty map" : c.name.includes("Night") ? "Night" : "Day");

const phone = matchMedia("(max-width: 640px)");
phone.addEventListener("change", () => update());

function renderViews() {
	const c = conf(), all = mapsOf(c.world);
	const kinds = ["isometric", "topdown"].filter((k) => counterpart(k));
	const layers = all.filter((k) => conf(k).renderView === c.renderView);
	$("#views").innerHTML =
		(worlds.length > 1 ? phone.matches
			? `<select id="world" aria-label="World">${worlds.map((w) => `<option value="${w}"${w === c.world ? " selected" : ""}>${WORLDS[w]}</option>`).join("")}</select>`
			: `<div class="seg">${worlds.map((w) => toggle(`world:${w}`, w === c.world, WORLDS[w])).join("")}</div>` : "") +
		(layers.length > 1 ? `<select id="layer" aria-label="Map layer">${layers.map((k) => `<option value="${esc(k)}"${k === view ? " selected" : ""}>${layerName(conf(k))}</option>`).join("")}</select>` : "") +
		(kinds.length > 1 ? `<div class="seg">${kinds.map((k) => toggle(`view:${k}`, k === c.renderView, k === "topdown" ? "2D" : "3D")).join("")}</div>` : "");
}

const placeRow = (m, note) => `<button data-act="marker:${markers.indexOf(m)}">${face(m.icon)}<span>${esc(m.title)}</span><small>${esc(note)}</small></button>`;

function renderSearch() {
	const world = conf().world, here = markers.filter((m) => m.world === world), found = here.filter(matches);
	const filtered = query.trim() || hermit || hidden.size;
	const clear = filtered ? `<button data-act="clear">Clear filters</button>` : "";
	$("#find").hidden = step !== 0;
	$("#q").setAttribute("aria-expanded", browsing);
	const box = $("#results"), scroll = $(".heads", box)?.scrollLeft;
	box.hidden = !browsing;
	if (browsing) {
		const count = {};
		for (const m of here) for (const h of m.hermits) count[h] = (count[h] || 0) + 1;
		const heads = Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b));
		box.innerHTML = `
			${heads.length ? `<div class="heads" role="group" aria-label="Hermits">${heads.map((h) => { const name = `${HERMITS[h]}, ${plural(count[h], "place")}`; return `<button data-act="hermit:${h}" aria-pressed="${hermit === h}" title="${name}" aria-label="${name}">${face(hermitIcon(h))}</button>`; }).join("")}</div>` : ""}
			<div class="chips" role="group" aria-label="Categories">${groups.map((g) => toggle(`group:${g.id}`, !hidden.has(g.id), `${esc(g.name)}<span>${here.filter((m) => m.group === g.id).length}</span>`)).join("")}</div>
			<div class="n"><span>${plural(found.length, "place")}${hermit ? ` by ${HERMITS[hermit]}` : ""}</span>${clear}</div>
			<ul>${found.map((m) => `<li>${placeRow(m, m.groupName)}</li>`).join("")}</ul>`;
		if (scroll) $(".heads", box).scrollLeft = scroll;
	}
	$("#note").innerHTML = loadError ? `<div class="note">Markers did not load. <button data-act="retry">Try again</button></div>`
		: !browsing && filtered ? `<div class="note">${plural(found.length, "place")} shown ${clear}</div>` : "";
}

function renderCard() {
	const m = selected;
	if (!m || step) return void ($("#card").innerHTML = "");
	const near = markers.filter((x) => x !== m && x.world === m.world)
		.map((x) => ({ x, d: Math.round(Math.hypot(x.pos[0] - m.pos[0], x.pos[1] - m.pos[1])) }))
		.sort((a, b) => a.d - b.d).slice(0, 3);
	$("#card").innerHTML = `<article class="card">
		<button class="x" data-act="close" aria-label="Close">&times;</button>
		<div class="hero">${face(m.icon)}</div>
		<div class="in">
			<div><h2>${esc(m.title)}</h2><p>${esc(m.groupName)}</p>${m.by ? `<p>Marked by ${esc(m.by.join(", "))}</p>` : ""}</div>
			<div class="nums"><span><small>X</small>${m.pos[0]}</span><span><small>Y</small>${m.pos[2]}</span><span><small>Z</small>${m.pos[1]}</span></div>
			<div class="acts"><button class="btn" data-act="copy">Copy /tp</button>${counterpart("topdown") ? `<button class="btn" data-act="fix">Suggest a fix</button>` : ""}</div>
			${near.length ? `<div class="near"><b>Nearby</b>${near.map(({ x, d }) => placeRow(x, plural(d, "block"))).join("")}</div>` : ""}
		</div></article>`;
}

function renderAccount() {
	$("#account").hidden = !me;
	$("#maintainers").hidden = !!me;
	if (!me) return;
	const provider = me.id.split(":")[0];
	$("#account").textContent = me.name;
	$("#who-name").textContent = me.name;
	$("#who-about").textContent = `Signed in with ${{ discord: "Discord", github: "GitHub", dev: "a test account" }[provider]}. ${me.admin ? "You can approve suggestions." : "A maintainer approves what you suggest."}`;
	$("#who-id").textContent = me.id;
}

// Hides everything but the logo, the pins and the button that brings the rest back.
function setBare(on) {
	document.body.classList.toggle("bare", on);
	map.invalidateSize({ animate: false });
}

const eye = (off) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>${off ? '<path d="M4 3l16 18"/>' : ""}</svg>`;

function renderControls() {
	if (step) setBare(false);
	const bare = document.body.classList.contains("bare"), label = bare ? "Show controls" : "Hide controls";
	const canAdd = groups.length && counterpart("topdown");
	$("#fab").innerHTML = step || (selected && phone.matches) ? "" : `<div class="pos">X <span data-x></span>&nbsp; Z <span data-z></span></div>
		<div class="seg"><button data-act="zoom:-1" aria-label="Zoom out">&minus;</button><button data-act="zoom:1" aria-label="Zoom in">+</button></div>
		<button class="btn eye" data-act="bare" aria-label="${label}" title="${label}">${eye(!bare)}</button>
		${me?.admin ? `<button class="btn" data-act="review">Review${me.pending ? ` (${me.pending})` : ""}</button>` : ""}
		${canAdd ? `<button class="btn go" data-act="add">Add a marker</button>` : ""}`;
}

const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`).join("");
const describe = (m) => `${m.title}, ${groups.find((g) => g.id === m.group)?.name || m.group}, X ${m.pos[0]} Y ${m.pos[2]} Z ${m.pos[1]}`;

function reviewBody() {
	const others = otherSeasons.length ? `<p>Also waiting: ${otherSeasons.map((n) => `<a href="/season${n}?review">season ${n}</a>`).join(", ")}</p>` : "";
	const s = queue[0];
	if (!s) return `<div class="line"><div><h2>Nothing to review</h2><p>Season ${SEASON} is up to date.</p>${others}</div><button class="btn" data-act="finish">Done</button></div>`;
	const { action, id, marker } = s.change, old = placed.find((m) => m.id === id);
	const title = { add: "New", edit: "Change", delete: "Remove" }[action];
	return `<div class="line"><div><h2>${title}: ${esc((marker || old)?.title || "a marker that is already gone")}</h2>
		${old ? `<p>${action === "edit" ? "Now" : "Removes"}: ${esc(describe(old))}</p>` : ""}${marker ? `<p>${old ? "Becomes: " : ""}${esc(describe(marker))}</p>` : ""}
		<p>From ${esc(s.user_name)} (${esc(s.user_id.split(":")[0])}), ${new Date(s.created * 1000).toLocaleDateString()}. ${s.change.by ? "Wants their name on the map. " : ""}${queue.length} waiting in this season.</p>${others}</div></div>
		<div class="acts"><button class="btn go" data-act="verdict:approve">Approve</button><button class="btn" data-act="verdict:reject">Reject</button><button class="btn" data-act="verdict:block">Block user</button><button class="btn" data-act="finish">Close</button></div>`;
}

let drawnSheet = "";
function renderSheet() {
	const key = JSON.stringify([step, drafts.length, me, problem, busy, queue[0]?.id, queue.length, fixing?.id]);
	if (key === drawnSheet) return; // keep what is typed in the form while the map moves
	drawnSheet = key;
	document.body.classList.toggle("placing", step === 1);
	const steps = ["Find the spot", "Describe it", "Send"].map((t, i) => `<li class="${i + 1 === step ? "on" : i + 1 < step ? "ok" : ""}">${t}</li>`).join("");
	const n = drafts.length, them = n === 1 ? "it" : "them", again = n < MAX_DRAFTS ? `<button class="btn" data-act="add">Add another</button>` : "";
	const providers = document.body.dataset.signin.split(",").map((p) => `<button class="btn go" data-act="signin:${p}">${{ discord: "Discord", github: "GitHub", dev: "Test account" }[p]}</button>`).join("");
	const body = {
		1: () => `<div class="line"><div><h2>X <span data-x></span> &nbsp;Z <span data-z></span></h2><p>${fixing ? `Move the ring to where ${esc(fixing.title)} should be, or keep it here to change the details.` : "Drag the map until the ring sits on the build."}</p></div>
			<div class="acts"><button class="btn" data-act="cancel">Cancel</button><button class="btn go" data-act="drop">Use this spot</button></div></div>`,
		2: () => `<form id="draft"><div class="fields">
			<label>Name<input name="title" required maxlength="100" autocomplete="off" value="${esc(fixing?.title || "")}"></label>
			<label>Hermit<select name="hermit">${fixing ? `<option value="keep">${esc(fixing.hermits.map((h) => HERMITS[h]).join(" and ") || "Keep current icon")}</option>` : ""}<option value="">No hermit</option>${options(Object.entries(HERMITS))}</select></label>
			<label>Category<select name="group">${options(groups.map((g) => [g.id, g.name]), fixing?.group)}</select></label>
			<label>Height<input name="y" type="number" value="${fixing?.pos[2] ?? SEA}" min="-64" max="320" required></label></div>
			<div class="acts">${fixing ? `<button class="btn gone" type="button" data-act="remove">It is gone, remove it</button>` : ""}<button class="btn" type="button" data-act="move">Move the spot</button><button class="btn go">Next</button></div></form>`,
		3: () => me
			? `<div class="line"><div><h2>${plural(n, "change")} ready</h2><p>Sending as ${esc(me.name)}. <button class="link" data-act="signout">Sign out</button></p>
				${drafts.some((c) => c.marker) ? `<label class="check"><input type="checkbox" id="show-name"${showName ? " checked" : ""}> Show my name on the map</label>` : ""}</div>
				<div class="acts"><button class="btn" data-act="finish">Discard</button>${again}<button class="btn go" data-act="send"${busy ? " disabled" : ""}>${busy ? "Sending" : "Send"}</button></div></div>`
			: `<div class="line"><div><h2>Sign in to send</h2><p>This keeps spam out. We save your username and account ID with the suggestion, never your email. <a href="/privacy" target="_blank">Privacy</a>, <a href="/terms" target="_blank">terms</a></p></div>
				<div class="acts"><button class="btn" data-act="finish">Discard</button>${again}<div class="acts">${providers}</div></div></div>`,
		4: () => `<div class="line"><div><h2>Waiting for approval</h2><p>A maintainer checks ${them} before ${n === 1 ? "it shows" : "they show"} on the map.</p></div><button class="btn" data-act="finish">Back to the map</button></div>`,
		5: reviewBody,
	}[step];
	$("#sheet").innerHTML = body ? `<section class="sheet">${step < 5 ? `<ol class="steps">${steps}</ol>` : ""}${body()}${problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : ""}</section>`
		: problem ? `<section class="sheet"><p class="problem" role="alert">${esc(problem)}</p></section>` : "";
	if (step === 2) $("#draft input").focus();
}

function renderCoords() {
	const [x, z] = spot || toBlock(cursor && !step ? cursor : map.getCenter());
	document.querySelectorAll("[data-x]").forEach((e) => (e.textContent = x));
	document.querySelectorAll("[data-z]").forEach((e) => (e.textContent = z));
	drawArrow();
}

// Points from the marker being fixed to its new spot.
function drawArrow() {
	let ends = [];
	if (fixing?.world === conf().world && (step === 1 || step === 2)) {
		const z = map.getZoom();
		const from = map.project(toLatLng(fixing.pos), z), to = map.project(spot ? toLatLng(spot) : map.getCenter(), z);
		const length = from.distanceTo(to), way = to.subtract(from).divideBy(length || 1);
		// Leave room for the pin, the 25px arrowhead, and the ring while it is shown.
		const start = 32, end = length - 25 - (spot ? 0 : 24);
		if (end > start) ends = [start, end].map((d) => map.unproject(from.add(way.multiplyBy(d)), z));
	}
	arrow.setLatLngs(ends);
}

function update() {
	drawPins();
	renderViews();
	renderSearch();
	renderCard();
	renderAccount();
	renderControls();
	renderSheet();
	renderCoords();
}

async function copyTeleport(button) {
	const [x, z, y] = selected.pos;
	try {
		await navigator.clipboard.writeText(`/tp ${x} ${y} ${z}`);
		button.textContent = "Copied";
	} catch {
		button.textContent = "Copy failed";
	}
	setTimeout(() => (button.textContent = "Copy /tp"), 1200);
}

function openAbout() {
	if (updated) $("#updated").textContent = `Season ${SEASON} markers last changed on ${new Date(updated).toLocaleDateString(undefined, { dateStyle: "long" })}.`;
	$("#about").showModal();
}

const refocus = (act) => $(`[data-act="${CSS.escape(act)}"]`)?.focus();
const actions = {
	view: (v) => setMap(counterpart(v)),
	world: (w) => {
		if (w === conf().world) return;
		const all = mapsOf(w);
		setMap(all.find((k) => conf(k).renderView === conf().renderView) || all[0]);
	},
	group: (g) => { hidden.has(g) ? hidden.delete(g) : hidden.add(g); selected = null; update(); refocus(`group:${g}`); },
	hermit: (h) => { hermit = hermit === h ? null : h; selected = null; update(); refocus(`hermit:${h}`); },
	clear: () => { hermit = null; $("#q").value = query = ""; hidden.clear(); update(); },
	marker: (i) => select(markers[i]),
	zoom: (d) => map.zoomIn(Number(d)),
	close: () => select(null),
	bare: () => { setBare(!document.body.classList.contains("bare")); selected = null; update(); refocus("bare"); },
	copy: (_, button) => copyTeleport(button),
	about: openAbout,
	add: () => startAdding(),
	fix: () => startAdding(selected),
	remove: () => addDraft({ action: "delete", id: fixing.id }),
	cancel: stopAdding,
	drop: () => { spot = toBlock(map.getCenter()).slice(0, 2); step = 2; update(); },
	move: () => { spot = null; step = 1; update(); },
	send: sendDrafts,
	signin: signIn,
	signout: () => {
		$("#who").close();
		attempt(async () => { await api("logout", {}); me = null; if (step === 5) finish(); });
	},
	account: () => $("#who").showModal(),
	review: openReview,
	verdict: review,
	finish,
	retry: () => start(),
};

document.addEventListener("click", (e) => {
	if (e.target.tagName !== "DIALOG") return;
	// The backdrop and the padding both report the dialog, so compare positions.
	const box = e.target.getBoundingClientRect();
	if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) e.target.close();
});
document.addEventListener("click", (e) => {
	const button = e.target.closest("[data-act]");
	if (!button) return;
	const [act, ...value] = button.dataset.act.split(":");
	actions[act](value.join(":"), button);
});
document.addEventListener("input", (e) => { if (e.target.id === "q") { query = e.target.value; selected = null; browsing = true; update(); } });
document.addEventListener("change", (e) => { if (e.target.id === "layer") setMap(e.target.value); if (e.target.id === "world") actions.world(e.target.value); if (e.target.id === "show-name") showName = e.target.checked; });
document.addEventListener("submit", (e) => { if (e.target.id === "draft") { e.preventDefault(); saveDraft(e.target); } });
document.addEventListener("keydown", (e) => {
	if (e.key !== "Escape" || $("dialog[open]")) return;
	if (browsing) { browsing = false; $("#q").blur(); update(); }
	else if (step === 1 || step === 2) stopAdding();
	else if (selected) select(null);
	else if (document.body.classList.contains("bare")) actions.bare();
	else if (query) { $("#q").value = query = ""; update(); }
});
document.addEventListener("keydown", (e) => {
	if (e.key === "/" && !step && !e.target.closest("input, select, dialog")) { e.preventDefault(); $("#q").focus(); }
});
$("#q").addEventListener("focus", () => { if (!browsing) { browsing = true; selected = null; update(); } });
document.addEventListener("pointerdown", (e) => { if (browsing && !e.target.closest("#find")) { browsing = false; update(); } });
addEventListener("beforeunload", (e) => { if (drafts.length && step !== 4 && !leaving) e.preventDefault(); });
addEventListener("hashchange", readHash);

map.on("zoomend", update).on("moveend", writeHash).on("move", renderCoords)
	.on("mousemove", (e) => { cursor = e.latlng; renderCoords(); })
	.on("click", (e) => { if (step === 1) map.panTo(e.latlng); else if (selected && !step) select(null); });

async function start() {
	loadError = false;
	try {
		const res = await fetch(document.body.dataset.markers, { cache: "no-cache" }); // always ask if it changed
		if (!res.ok) throw new Error(`Marker file: ${res.status}`);
		readSeason(await res.json());
		for (const g of groups) if (g.hidden) hidden.add(g.id);
	} catch (e) {
		console.error(e);
		loadError = true;
	}
	$("#season-info").innerHTML = `${placed.length ? plural(placed.length, "place") : ""}<small>${worlds.map((w) => WORLDS[w]).join(", ")}</small>`;
	if (!loadError) restoreDrafts();
	update();
	if (document.cookie.includes("signed_in=1")) me = await api("me").catch(() => null);
	update();
	if (me?.admin && !step && new URLSearchParams(location.search).has("review")) openReview();
}

$("#strip .on").scrollIntoView({ inline: "center", block: "nearest" });
if (!readHash()) setMap(CONFIG.mapsOrder[0]);
start();
