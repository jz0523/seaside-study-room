import { render } from "preact";
import { type Store, type UiState } from "../app/store";
import { App, type UiActions, type UiServices } from "./App";
import "./fonts.css";
import "./style.css";

export function mountUi(root: HTMLElement, store: Store<UiState>, actions: UiActions, services: UiServices = { preview: null }): void {
  render(<App store={store} actions={actions} services={services} />, root);
}

export function unmountUi(root: HTMLElement): void {
  render(null, root);
}
