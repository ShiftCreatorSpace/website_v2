// Placeholder data. Replaced by a Supabase query once the database is wired up.
const LOREM =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";

const PROJECTS = {
  1: { title: "Project 1", image: "Assets/create.jpg", date: "2026-11-01", author: "Author One", body: LOREM },
  2: { title: "Project 2", image: "Assets/ideate.png", date: "2026-11-08", author: "Author Two", body: LOREM },
  3: { title: "Project 3", image: "Assets/elevate.png", date: "2026-11-15", author: "Author Three", body: LOREM },
};

// The id comes from ?id=<id>, or from the last segment of the path.
const params = new URLSearchParams(window.location.search);
const id = params.get("id") || window.location.pathname.split("/").filter(Boolean).pop();
const project = PROJECTS[id];

if (!project) {
  document.getElementById("not-found").hidden = false;
} else {
  document.title = `${project.title} | Shift Creator Space`;
  const img = document.getElementById("project-image");
  img.src = project.image;
  img.alt = project.title;
  document.getElementById("project-title").textContent = project.title;
  document.getElementById("project-date").textContent = new Date(project.date + "T00:00:00").toLocaleDateString();
  document.getElementById("project-author").textContent = project.author;
  document.getElementById("project-body").textContent = project.body;
  document.getElementById("project").hidden = false;
}
