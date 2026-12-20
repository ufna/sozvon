import { Room, RoomEvent, Track } from "livekit-client";

// LiveKit Room Composite Egress opens this view in a dedicated browser.
const query = new URLSearchParams(location.search);
history.replaceState(null, "", location.pathname);
const grid = document.querySelector("main");
const room = new Room();
const resize = () => {
	const count = grid.querySelector("[data-screen]") ? 1 : grid.childElementCount;
	grid.style.gridTemplateColumns = "repeat(" + Math.max(1, Math.ceil(Math.sqrt(count))) + ", minmax(0,1fr))";
};
room.on(RoomEvent.TrackSubscribed, (track) => {
	const element = track.attach();
	if (track.kind === Track.Kind.Video) {
		if (track.source === Track.Source.ScreenShare) element.dataset.screen = "";
		grid.append(element);
		resize();
	} else document.body.append(element);
	element.play().catch(() => {});
});
room.on(RoomEvent.TrackUnsubscribed, (track) => {
	for (const element of track.detach()) element.remove();
	resize();
});
let idle;
room.on(RoomEvent.ParticipantConnected, () => clearTimeout(idle));
room.on(RoomEvent.ParticipantDisconnected, () => {
	clearTimeout(idle);
	idle = setTimeout(() => {
		if (!room.remoteParticipants.size) room.disconnect();
	}, 15000);
});
room.on(RoomEvent.Disconnected, () => {
	clearTimeout(idle);
	console.log("END_RECORDING");
});
if (query.has("url") && query.has("token")) {
	await room.connect(query.get("url"), query.get("token"));
	// Muted participants may start sharing later. Do not wait for a first track.
	console.log("START_RECORDING");
}
