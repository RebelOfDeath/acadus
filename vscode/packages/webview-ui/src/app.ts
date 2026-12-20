/** Render the app shell into `root`. The real views arrive with the UI kit. */
export function mountApp(root: HTMLElement): void {
  root.replaceChildren();
  const heading = document.createElement('h1');
  heading.textContent = 'Acadus';
  const status = document.createElement('p');
  status.className = 'acadus-status';
  status.textContent = 'Nothing to show yet.';
  root.append(heading, status);
}
