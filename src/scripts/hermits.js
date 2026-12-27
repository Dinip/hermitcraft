// Which hermits an icon name stands for. Shared builds join them, like "doc-rendog.png".
export const HERMITS = { bdubs: "Bdubs", beef: "Beef", biffa: "Biffa", cleo: "Cleo", cub: "Cub", doc: "Doc", etho: "Etho", false: "False", gemini: "Gem", grian: "Grian", hypno: "Hypno", ijevin: "Jevin", impulse: "Impulse", iskall: "Iskall", jessassin: "Jessassin", joe: "Joe", joel: "Joel", keralis: "Keralis", mumbo: "Mumbo", pearl: "Pearl", python: "Python", rendog: "Ren", scar: "Scar", skizz: "Skizz", stress: "Stress", tango: "Tango", tfc: "TFC", topmass: "Topmass", wels: "Wels", xb: "xB", xisuma: "Xisuma", zedaph: "Zedaph", zueljin: "Zueljin" };

const partsOf = (icon) => icon.replace(/\.png$/, "").split("-");
const isHermit = (id) => Object.hasOwn(HERMITS, id);

export const hermitsIn = (icon) => [...new Set(partsOf(icon).map((part) => part.replace(/2$/, "")).filter(isHermit))];

// The image files that make up an icon. Shared builds have no file of their own.
export function facesIn(icon) {
	const parts = partsOf(icon);
	return parts.length > 1 && hermitsIn(icon).length === parts.length ? parts.map((part) => `${part}.png`) : [icon];
}

// Bdubs and Cub changed skins in season 10.
export const hermitIcon = (id, season) => (season >= 10 && ["bdubs", "cub"].includes(id) ? `${id}2.png` : `${id}.png`);

// Sorted, so the same group always gets the same name.
export const iconFor = (ids, season) => `${[...new Set(ids)].filter(isHermit).sort().map((id) => hermitIcon(id, season).slice(0, -4)).join("-") || "poi"}.png`;
