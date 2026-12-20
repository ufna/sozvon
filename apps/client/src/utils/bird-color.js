export const FEATHERS = [ "#63e2d3", "#ffda56", "#cc9eff", "#fa967b" ];

export function validColor(color) {
	return typeof color === "string" && (/^#[0-9a-f]{6}$/i).test(color);
}

// Older peers only send a name. Keep their color stable as the grid changes.
export function birdColor(user, mine) {
	const color = user?.main ? mine : user?.color;
	if (validColor(color)) return color;
	if (user?.main) return FEATHERS[0];
	const seed = Array.from(user?.identity || "").reduce((n, c) => n + c.codePointAt(0), 0);
	return FEATHERS[1 + seed % 3];
}

// Keep the chosen HEX for the picker and tile tint. Lift only the displayed
// fill if the silhouette would disappear into a dark tile.
function luminance(rgb) {
	const [ r, g, b ] = rgb.map((value) => {
		const c = value / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function birdStyle(color) {
	const rgb = color.slice(1).match(/../g).map((pair) => parseInt(pair, 16));
	const light = luminance(rgb);
	const background = luminance(rgb.map((v, i) => v * 0.07 + [ 20, 24, 28 ][i] * 0.93));
	function contrast(ratio) {
		const target = (background + 0.05) * ratio - 0.05;
		if (light >= target) return color;
		const lift = Math.ceil(100 * (target - light) / (1 - light));
		return "color-mix(in srgb-linear, var(--bird), white " + lift + "%)";
	}
	return { "--bird": color, "--bird-fill": contrast(3), "--signal": contrast(4.5) };
}
