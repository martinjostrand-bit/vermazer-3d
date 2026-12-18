import { showModels } from "./render/preview";

// Spec 3D-11 (Previews) and 4.3: with `?preview=models` the page shows the models of 3D-6
// instead of the game; without `?preview`, or with another value, it shows the game, from its
// splash screen.
if (new URLSearchParams(location.search).get("preview") === "models") {
  (document.getElementById("splash") as HTMLElement).hidden = true;
  showModels(
    document.getElementById("game") as HTMLCanvasElement,
    document.getElementById("models") as HTMLElement,
  );
} else {
  void import("./game");
}
