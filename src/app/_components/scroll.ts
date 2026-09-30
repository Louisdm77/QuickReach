/** Scroll the signed-in app's content area (or the window on other pages) to the top. */
export function scrollAppToTop(smooth = false): void {
  const area = document.querySelector<HTMLElement>("[data-app-scroll]");
  const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
  if (area) area.scrollTo({ top: 0, behavior });
  else window.scrollTo({ top: 0, behavior });
}

export function appScrollTop(): number {
  return document.querySelector<HTMLElement>("[data-app-scroll]")?.scrollTop ?? window.scrollY;
}
