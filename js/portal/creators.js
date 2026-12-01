// Placeholder data. Replaced by a Supabase query once the database is wired up.
const CREATORS = [
  { name: "Creator One", major: "Computer Science", grad: "May 2027", color: "red" },
  { name: "Creator Two", major: "Art & Design", grad: "May 2026", color: "green" },
  { name: "Creator Three", major: "Film Studies", grad: "Dec 2026", color: "blue" },
  { name: "Creator Four", major: "Theatre", grad: "May 2028", color: "red" },
  { name: "Creator Five", major: "English", grad: "May 2027", color: "green" },
  { name: "Creator Six", major: "Music", grad: "May 2029", color: "blue" },
  { name: "Creator Seven", major: "Mechanical Engineering", grad: "May 2027", color: "red" },
  { name: "Creator Eight", major: "Creative Writing", grad: "Dec 2027", color: "green" },
  { name: "Creator Nine", major: "Architecture", grad: "May 2028", color: "blue" },
  { name: "Creator Ten", major: "Information Science", grad: "May 2026", color: "red" },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createCard(c) {
  const li = document.createElement("li");
  const button = el("button", "card");
  button.type = "button";
  button.setAttribute("aria-pressed", "false");
  button.setAttribute("aria-label", `${c.name}, ${c.major}, ${c.grad}. Click to flip.`);

  const inner = el("div", "card-inner");

  const front = el("div", "card-front");
  const photo = el("div", "card-photo");
  photo.setAttribute("aria-hidden", "true");
  const info = el("div", "card-info");
  info.append(el("p", "card-name", c.name), el("p", "", c.major), el("p", "", `Class of ${c.grad}`));
  front.append(photo, info);

  const back = el("div", `card-back ${c.color}`);
  inner.append(front, back);
  button.append(inner);

  button.addEventListener("click", () => {
    const flipped = button.classList.toggle("flipped");
    button.setAttribute("aria-pressed", String(flipped));
  });

  li.append(button);
  return li;
}

const cards = CREATORS.map((c) => ({ c, li: createCard(c) }));
document.getElementById("cards").append(...cards.map((x) => x.li));

const search = document.getElementById("search");
const noResults = document.getElementById("no-results");

function applyFilter() {
  const q = search.value.trim().toLowerCase();
  let shown = 0;
  for (const { c, li } of cards) {
    const match = `${c.name} ${c.major} ${c.grad}`.toLowerCase().includes(q);
    li.hidden = !match;
    if (match) shown++;
  }
  noResults.hidden = shown > 0;

  const url = new URL(window.location);
  if (q) url.searchParams.set("q", search.value.trim());
  else url.searchParams.delete("q");
  history.replaceState(null, "", url);
}

search.value = new URLSearchParams(window.location.search).get("q") || "";
search.addEventListener("input", applyFilter);
applyFilter();
