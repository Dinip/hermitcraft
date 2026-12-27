import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { HERMITS, facesIn, hermitIcon, hermitsIn, iconFor } from "../src/scripts/hermits.js";

test("a group gets one name, whatever order it was picked in", () => {
	assert.equal(iconFor(["rendog", "", "doc"], 8), "doc-rendog.png");
	assert.equal(iconFor(["doc", "rendog", "doc"], 8), "doc-rendog.png");
	assert.equal(iconFor(["etho", "bdubs"], 9), "bdubs-etho.png");
	assert.equal(iconFor(["etho", "bdubs"], 10), "bdubs2-etho.png");
	assert.equal(iconFor(["", "", ""], 10), "poi.png");
});

test("names give back their hermits and faces", () => {
	assert.deepEqual(hermitsIn("bdubs2-cub2-etho.png"), ["bdubs", "cub", "etho"]);
	assert.deepEqual(facesIn("bdubs2-etho.png"), ["bdubs2.png", "etho.png"]);
	assert.deepEqual(facesIn("impulse-skizz-tango.png"), ["impulse.png", "skizz.png", "tango.png"]);
	assert.deepEqual(facesIn("cub2.png"), ["cub2.png"]);
	for (const icon of ["poi.png", "sahara.png", "DO3.png", "doc-sahara.png"]) assert.deepEqual(facesIn(icon), [icon]);
	assert.deepEqual(hermitsIn("sahara.png"), []);
});

test("every hermit has an image", () => {
	for (const id of Object.keys(HERMITS)) for (const season of [9, 10]) assert.ok(existsSync(`public/icons/${hermitIcon(id, season)}`), id);
});
