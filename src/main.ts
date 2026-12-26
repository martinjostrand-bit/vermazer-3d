import { showModels } from "./render/preview";

// Spec 3D-11 (Previews) and 4.3: with `?preview=models` the page shows the models of 3D-6, and
// with `?preview=sounds` the sounds of 3D-8, instead of the game; without `?preview`, or with
// another value, it shows the game, from its splash screen.
const preview = new URLSearchParams(location.search).get("preview");
if (preview === "models") {
  showModels(
    document.getElementById("game") as HTMLCanvasElement,
    document.getElementById("models") as HTMLElement,
  );
} else if (preview === "sounds") {
  void import("./sound").then(({ showSounds }) =>
    showSounds(document.getElementById("sounds") as HTMLElement),
  );
} else {
  void import("./game");
}
