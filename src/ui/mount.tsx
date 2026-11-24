import { render } from "preact";
import { type Store, type UiState } from "../app/store";
import { App, type UiActions } from "./App";
import "./style.css";

export function mountUi(root: HTMLElement, store: Store<UiState>, actions: UiActions): void {
  render(<App store={store} actions={actions} />, root);
}

export function unmountUi(root: HTMLElement): void {
  render(null, root);
}
