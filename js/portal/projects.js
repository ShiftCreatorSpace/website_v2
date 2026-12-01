const search = document.getElementById("search");
const items = [...document.querySelectorAll("#projects > div")];
const noResults = document.getElementById("no-results");

function applyFilter() {
  const q = search.value.trim().toLowerCase();
  let shown = 0;
  for (const item of items) {
    const match = item.textContent.toLowerCase().includes(q);
    item.hidden = !match;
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
