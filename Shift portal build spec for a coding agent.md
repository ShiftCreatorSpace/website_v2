# Shift portal: build spec for a coding agent

Nov 30, 2026 · @Lucas

## Overview and ground rules

Build a members-only portal for Shift Creator Space inside the existing static site repo (`ShiftCreatorSpace/website_v2`), backed by Supabase (Postgres, Google sign-in, Storage) and a Slack bot that imports #show\_n\_tell posts.

Members get a directory of member and alumni cards, a feed and archive of projects, project pages, a create form, and a share-out view for sandbox meetings. Posts made in Slack are imported automatically. Posts made on the site are never sent to Slack.

### Decisions already made

- The portal extends the existing site. Do not add a framework or a bundler.
- Cards use one fixed template. Custom card designs come later, so the schema has unused columns for them.
- No AI in version 1. A Slack post's title is its first line, and authors choose a category on the site.
- Everything requires sign-in. Nothing is public in version 1, but the schema carries the fields for it.
- The first version includes everything in this spec. The Build order section gives the sequence.

### State of the repo

The repo is a static HTML, CSS, and JavaScript site exported from a Webflow template. It has `index.html`, `style.css`, `js/main.js`, `Assets/`, `pages/`, and `archive/`. It has no `package.json`, no build step, and no server code. The hosting platform is not known.

### Ground rules

- Write plain HTML, CSS, and ES modules. Load `@supabase/supabase-js` v2 as a module from a CDN. Do not add a `package.json` for the site. The Edge Functions use Deno and live under `supabase/`.
- The repo is public. Never commit secrets. The Supabase URL and anon key may be committed, because they are public by design. The service role key, Slack bot token, and Slack signing secret exist only as Supabase function secrets.
- Because the pages are static and public, Row Level Security is the only access control. Enable it on every table. No table gets a policy for the `anon` role.
- Browser code talks to Supabase directly. Only the Slack import code uses the service role.
- Never put user-written text into the page with `innerHTML`. Use `textContent` and DOM nodes.
- In code and the database the thing is a "post." In labels and URLs members see, it is a "project."
- Design for phones first. Members will post and present from them.
- Keep pages fast: lazy-load images, load no large libraries, and keep the card grid light.

## Repository layout

Add these files next to the existing ones. Leave `index.html`, `style.css`, and `js/main.js` unchanged, except for one link added at the end (see the last build step).

```text
login.html            sign-in page
projects.html         feed and archive
project.html          one project (view and edit)
creators.html         directory of member and alumni cards
create.html           new project form
shareout.html         share-out view for sandbox meetings
css/portal.css        styles for all portal pages
js/portal/config.js   SUPABASE_URL and SUPABASE_ANON_KEY
js/portal/supabase.js creates the client
js/portal/auth.js     signIn, signOut, requireMember
js/portal/api.js      every database and storage call
js/portal/ui.js       escape, linkify, video embeds, dates, signed image URLs
js/portal/<page>.js   one script per page, loaded with type=module
supabase/config.toml
supabase/migrations/0001_init.sql
supabase/functions/_shared/   import code and tests
supabase/functions/slack-events/index.ts
supabase/functions/slack-backfill/index.ts
docs/SETUP.md         Supabase, Slack app, secrets, roster import
```

**Links and URLs.** Link between portal pages with the `.html` names, so the portal works on any static host. Short paths such as `/login` or `/project/<uid>` depend on host settings and are outside this spec. `project.html` must read the project ID from `?id=<uid>` or from the last segment of the path, so a rewrite rule can be added later without code changes.

**Shared header.** Every portal page uses the same header with links to Projects, Creators, Create, and Share-out, plus the member's name and a sign-out button. Copy the fonts and the look of the main site's header from `index.html` where practical.

## Database and security

Put all of this in `supabase/migrations/0001_init.sql`. It is shown here in two parts: tables and functions, then security rules and storage.

### Tables and functions

```sql
create extension if not exists pgcrypto;

-- One row per member or alumnus. The core team creates these rows before launch.
create table members (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text not null unique check (email = lower(email)),  -- Google account they sign in with
  uniqname text not null unique,
  slack_user_id text not null unique,
  name text not null,
  grad_date date not null,
  is_alumni boolean not null default false,
  major text not null,
  bio text,
  interests text[] not null default '{}',
  phone text,
  instagram text,
  public_linkedin text,                                   -- reserved, unused in version 1
  public_email text,                                      -- reserved, unused in version 1
  public_card_opt_in boolean not null default false,      -- reserved, unused in version 1
  card_image_path text,                                   -- reserved for custom card designs
  card_status text not null default 'none'
    check (card_status in ('none', 'pending', 'approved', 'rejected')),  -- reserved
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table posts (
  id uuid primary key default gen_random_uuid(),          -- the UID used in project URLs
  created_by uuid not null references members (id),
  source text not null check (source in ('slack', 'site')),
  slack_channel_id text,
  slack_ts text,                                          -- Slack message timestamp
  slack_thread_url text,
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '',
  category text not null default 'misc'
    check (category in ('tech', 'art', 'acting', 'writing', 'misc')),
  keywords text[] not null default '{}',
  video_urls text[] not null default '{}',
  visibility text not null default 'members' check (visibility in ('members', 'public')),
  edited_on_site boolean not null default false,
  posted_at timestamptz not null default now(),           -- Slack time for imports
  updated_at timestamptz not null default now(),
  search tsvector,                                        -- filled by trigger
  unique (slack_channel_id, slack_ts)
);

create table post_authors (
  post_id uuid not null references posts (id) on delete cascade,
  member_id uuid not null references members (id) on delete cascade,
  primary key (post_id, member_id)
);

create table post_images (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references posts (id) on delete cascade,
  storage_path text not null,                             -- path in the post-images bucket
  position int not null default 0
);

-- Core team adds one row per sandbox meeting (in the Supabase table editor).
create table sandbox_sessions (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz,
  label text
);

-- Written only by the Slack functions.
create table slack_import_log (
  id bigint generated always as identity primary key,
  slack_channel_id text,
  slack_ts text,
  slack_user_id text,
  status text not null,          -- imported, updated, ignored, unmatched, error
  detail text,
  created_at timestamptz not null default now()
);

create index posts_posted_at on posts (posted_at desc);
create index posts_category on posts (category);
create index posts_search on posts using gin (search);
create index post_authors_member on post_authors (member_id);

-- Keeps the search column current. Edits by a signed-in member make the site copy
-- the source of truth. Updates by the service role (the Slack functions) do not.
create function posts_before_write() returns trigger language plpgsql as $$
begin
  new.search := to_tsvector('english',
    coalesce(new.title, '') || ' ' || coalesce(new.body, '') || ' ' ||
    coalesce(array_to_string(new.keywords, ' '), ''));
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if auth.jwt() ->> 'role' = 'authenticated' then
      new.edited_on_site := true;
    end if;
  end if;
  return new;
end $$;

create trigger posts_before_write before insert or update on posts
  for each row execute function posts_before_write();

-- Helpers used by the security rules.
create function my_member_id() returns uuid
  language sql stable security definer set search_path = public as $$
  select id from members where auth_user_id = auth.uid() $$;

create function is_member() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where auth_user_id = auth.uid()) $$;

create function is_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where auth_user_id = auth.uid() and is_admin) $$;

create function is_post_author(p uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from post_authors pa join members m on m.id = pa.member_id
    where pa.post_id = p and m.auth_user_id = auth.uid()) $$;

-- Called after every sign-in. Links the Google account to the member row with the
-- same email, then returns that row, or null if the person is not on the roster.
create function claim_member() returns members
  language plpgsql security definer set search_path = public as $$
declare m members;
begin
  update members set auth_user_id = auth.uid()
    where email = lower(auth.jwt() ->> 'email') and auth_user_id is null;
  select * into m from members where auth_user_id = auth.uid();
  if not found then return null; end if;
  return m;
end $$;

revoke execute on function claim_member() from public, anon;
grant execute on function claim_member() to authenticated;
```

### Security rules and storage

No policy for the `anon` role exists on any table. No policy for `visibility = 'public'` exists in version 1.

```sql
alter table members enable row level security;
alter table posts enable row level security;
alter table post_authors enable row level security;
alter table post_images enable row level security;
alter table sandbox_sessions enable row level security;
alter table slack_import_log enable row level security;   -- no policies: service role only

-- members: any member reads all cards. A member edits only their own card, and only these columns.
create policy members_read on members for select to authenticated using (is_member());
create policy members_update_own on members for update to authenticated
  using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());
revoke update on members from authenticated;
grant update (name, major, bio, interests, phone, instagram, public_linkedin, public_email)
  on members to authenticated;

-- posts: members read all. Members create site posts as themselves. Authors and admins edit and delete.
create policy posts_read on posts for select to authenticated using (is_member());
create policy posts_insert on posts for insert to authenticated
  with check (is_member() and source = 'site' and visibility = 'members'
              and created_by = my_member_id() and not edited_on_site
              and slack_channel_id is null and slack_ts is null);
create policy posts_update on posts for update to authenticated
  using (is_post_author(id) or is_admin()) with check (is_post_author(id) or is_admin());
create policy posts_delete on posts for delete to authenticated
  using (is_post_author(id) or is_admin());
revoke update on posts from authenticated;
grant update (title, body, category, keywords, video_urls) on posts to authenticated;

-- post_authors and post_images: members read. The creator or an author adds. Authors and admins remove.
create policy post_authors_read on post_authors for select to authenticated using (is_member());
create policy post_authors_insert on post_authors for insert to authenticated
  with check (exists (select 1 from posts p where p.id = post_id
                      and (p.created_by = my_member_id() or is_post_author(p.id))));
create policy post_authors_delete on post_authors for delete to authenticated
  using (is_post_author(post_id) or is_admin());

create policy post_images_read on post_images for select to authenticated using (is_member());
create policy post_images_insert on post_images for insert to authenticated
  with check (is_post_author(post_id));
create policy post_images_update on post_images for update to authenticated
  using (is_post_author(post_id)) with check (is_post_author(post_id));
create policy post_images_delete on post_images for delete to authenticated
  using (is_post_author(post_id) or is_admin());

-- sandbox_sessions: members read. The core team writes in the Supabase table editor.
create policy sandbox_sessions_read on sandbox_sessions for select to authenticated using (is_member());

-- Private bucket. Files live at posts/<post id>/<file name>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

create policy post_images_files_read on storage.objects for select to authenticated
  using (bucket_id = 'post-images' and is_member());
create policy post_images_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images'
              and is_post_author(((storage.foldername(name))[2])::uuid));
create policy post_images_files_remove on storage.objects for delete to authenticated
  using (bucket_id = 'post-images'
         and (is_admin() or is_post_author(((storage.foldername(name))[2])::uuid)));
```

### Changes from the data model sketch

- `email` is required on members, because Google sign-in is matched to the roster by email.
- `created_by` and the `post_images` table exist so the policies can tell who may edit a post and its files.
- `slack_channel_id` and `slack_ts` identify the Slack message, which makes imports safe to repeat and lets Slack edits find their post.
- `edited_on_site` records the sync rule: once an author edits on the site, Slack edits stop changing the post.
- `category` is required with a default of `misc`, because the feed filters by it.
- `sandbox_sessions` stores sandbox meeting times, which the share-out view needs.
- `slack_import_log` records what the bot did, including posts it could not match to a member.
- The unused columns for public access and custom cards are there so those features need no migration.

## Authentication

People sign in with Google through Supabase Auth, and the app admits only people whose email is on the roster in the `members` table.

**Supabase setup.** Enable the Google provider. Add the production site URL and `http://localhost:*` to the allowed redirect URLs. Document these steps in `docs/SETUP.md`.

**Sign-in.** The button on `login.html` calls `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: <origin>/projects.html } })`. If a `next` query parameter is present, send the person there after sign-in instead, but only if it is a path on this site.

**Member check.** `requireMember()` in `js/portal/auth.js` runs at the top of every page except `login.html`:

1. Read the session. If there is none, redirect to `login.html?next=<current page>`.
2. Call the `claim_member()` function. If it returns no row, sign the person out and redirect to `login.html?error=not_a_member`.
3. Otherwise store the member row in module state, remove the `gated` class from `<body>`, and return the member.

Every page starts with `<body class="gated">`, and `portal.css` hides `.gated` content, so nothing flashes before the check finishes.

**Login page.** If the person is already signed in, redirect them on. Show a plain message for `error=not_a_member`: "This Google account isn't on the Shift roster. Ask the core team to add it." Show a generic message for any other error.

**Alumni and other accounts.** Anyone can finish Google sign-in, but without a matching `members` row every security rule returns nothing. Alumni who don't use a university address sign in with whichever Google account the core team put in their row.

**Roster import.** The core team adds rows to `members` by CSV import in the Supabase table editor. Required columns: `email` (lowercase), `uniqname`, `slack_user_id`, `name`, `grad_date`, `is_alumni`, `major`. Document the Slack step in `docs/SETUP.md`: in Slack, open the person's profile, choose the three-dot menu, and copy the member ID.

## Slack bot

Two Supabase Edge Functions (Deno) handle Slack. `slack-events` imports live messages and `slack-backfill` imports history. Both call the same import code in `supabase/functions/_shared/`.

### Slack app setup

Document these steps in `docs/SETUP.md`.

- Bot token scopes: `channels:history`, `channels:read`, `files:read`. Add `chat:write` only if the thread reply is turned on.
- Event subscription: set the request URL to `https://<project-ref>.supabase.co/functions/v1/slack-events` and subscribe to the bot event `message.channels`. If the channel is private, use `message.groups` and `groups:history` instead.
- Invite the bot to #show\_n\_tell. The code handles only the channel in `SHOW_N_TELL_CHANNEL_ID`.
- In `supabase/config.toml`, set `verify_jwt = false` for both functions. Slack cannot send a Supabase token, so the signature check and the backfill secret protect them.

### slack-events

1. Read the raw request body. Compute `v0=` plus the hex HMAC-SHA256 of `v0:<X-Slack-Request-Timestamp>:<raw body>` with `SLACK_SIGNING_SECRET`. Compare it to `X-Slack-Signature` in constant time. Reject the request with 401 if they differ or if the timestamp is more than 5 minutes old.
2. If the body is a `url_verification`, return its `challenge`.
3. For an `event_callback`, return 200 at once and do the work with `EdgeRuntime.waitUntil`. Slack retries slow responses, and every import is safe to repeat.
4. Route the event:

| Event | Action |
| --- | --- |
| `message` with no subtype or `file_share`, not from a bot, top-level (no `thread_ts`, or `thread_ts` equals `ts`), in the configured channel | `importMessage` |
| `message` with subtype `message_changed`, top-level, in the configured channel | `updateMessage` |
| `message_deleted` | Log `ignored`. Never delete anything. |
| Anything else (thread replies, joins, other channels, DMs) | Ignore without logging. |

### importMessage

1. Find the member whose `slack_user_id` equals `message.user`. If there is none, log `unmatched` and stop. The core team can fix the roster and run the backfill, which imports the message then.
2. Convert the text to plain text. `<https://x|label>` becomes `label (https://x)`, and `<https://x>` becomes `https://x`. `<@U123>` becomes `@` plus the member's name, or `@someone` if unknown. `<#C123|name>` becomes `#name`. Decode `&amp;`, `&lt;`, and `&gt;`. Keep line breaks.
3. Title: the first non-empty line of the converted text, trimmed, cut at 100 characters on a word boundary with an ellipsis. Use `Untitled project` if there is no text. Body: the full converted text.
4. Insert the post with `source = 'slack'`, `created_by` set to the member, `category = 'misc'`, `posted_at` taken from `ts`, and `slack_thread_url` set to `<SLACK_WORKSPACE_URL>/archives/<channel>/p<ts without the dot>`. If a post with the same `slack_channel_id` and `slack_ts` exists, skip to step 6 with that post.
5. Insert the `post_authors` row for the member.
6. For each file whose mimetype starts with `image/`, download `url_private` with the header `Authorization: Bearer <SLACK_BOT_TOKEN>`. For HEIC files, download `thumb_1024` instead. If the response is not an image or is over 10 MB, log `error` and skip that file. Upload it to the `post-images` bucket at `posts/<post id>/<index>-<random>.<ext>` and insert a `post_images` row with `position` set to the index. For a post that already existed, upload only the images that are missing.
7. Log `imported`. If `BOT_REPLY_ENABLED` is `true`, reply in the Slack thread with a link to `<SITE_URL>/project.html?id=<post id>`. This is off by default.

### updateMessage

Find the post by channel and `message.ts`. If none exists, run `importMessage`. If `edited_on_site` is true, log `ignored` and stop. Otherwise recompute the title and body and update the post. Leave images alone. These updates use the service role, so the database trigger keeps `edited_on_site` false.

### slack-backfill

A POST request with the header `x-backfill-secret` equal to `BACKFILL_SECRET`. The optional JSON body is `{ "oldest": "<ts>", "cursor": "<cursor>" }`. The function reads `conversations.history` 100 messages at a time and runs `importMessage` on each message that passes the same filter as live events. It returns `{ imported, skipped, unmatched, next_cursor }`, and the caller repeats the request with `next_cursor` until it is null. On HTTP 429, wait the `Retry-After` seconds. Order does not matter, because each post takes its time from its Slack message. Slack's plan may limit how far back history goes, and reaching that limit is not an error. Put a `curl` loop for this in `docs/SETUP.md`.

### Secrets

| Name | Purpose |
| --- | --- |
| `SLACK_SIGNING_SECRET` | Verifies requests from Slack |
| `SLACK_BOT_TOKEN` | Downloads images and posts replies |
| `SHOW_N_TELL_CHANNEL_ID` | The only channel the bot reads |
| `SLACK_WORKSPACE_URL` | Builds links to Slack threads, for example `https://<workspace>.slack.com` |
| `SITE_URL` | Builds links to projects |
| `BACKFILL_SECRET` | Protects the backfill function |
| `BOT_REPLY_ENABLED` | `true` turns on the thread reply. Default `false`. |

Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions.

### Tests

Add Deno tests with fixtures under `_shared/` for: signature checks (valid, wrong secret, stale timestamp), Slack text conversion, title rules (multi-line, over 100 characters, empty), and routing (thread replies, bot messages, and deletions are ignored).

## Pages

The login page is described under Authentication. Every other page starts with `requireMember()`.

### Rules for all pages

- Every list and detail view has a loading state, an empty state, and an error state.
- Build the page with DOM methods and `textContent`. `js/portal/ui.js` provides these helpers:
  - `linkify(text)` turns http and https URLs into links with `target="_blank"` and `rel="noopener noreferrer"`, and leaves everything else as text.
  - `videoEmbed(url)` turns YouTube (watch and youtu.be) and Vimeo URLs into iframes. Any other URL becomes a plain link.
  - `imageUrl(path)` returns a signed URL valid for one hour and caches it in memory for 50 minutes.
- Do not use Supabase image transformations, which need a paid plan. Add `loading="lazy"` to images.
- Image alt text is the project title plus the image number.
- Use real buttons and links, visible focus styles, `<dialog>` for modals, and readable contrast.
- Show a person's class as "Class of \<year of grad\_date>" and show an Alumni badge when `is_alumni` is true.

### projects.html (feed and archive)

- Newest first by `posted_at`, 20 per page, with a Load more button.
- Each result shows the first image (or a plain placeholder), the title, the author names (each linking to `creators.html?m=<uniqname>`), the date, and a category chip.
- Filters, all mirrored in the query string so links can be shared:
  - `q`: search with `.textSearch('search', q, { type: 'websearch', config: 'english' })`.
  - `category`: one of tech, art, acting, writing, misc.
  - `keyword`: `.contains('keywords', [keyword])`. Clicking any keyword chip on the site sets it.
  - `author`: a member ID, using `post_authors!inner`.
  - `from` and `to`: dates, applied to `posted_at`.
- A Clear filters button resets them.
- Select `id, title, category, posted_at, keywords, post_images(storage_path, position), post_authors(members(id, name, uniqname))`.

### project.html

- Show the title, authors, date, category, keyword chips, all images (tap to enlarge), the body with line breaks and links, video embeds, and a View in Slack link when `slack_thread_url` is set.
- Authors and admins see Edit and Delete.
- Edit mode works in place on the same page. It covers the title (required, at most 120 characters), body, category, keywords (comma separated, at most 10, lowercased), video URLs, images (remove, move up or down, add more under the same rules as the create form), and authors (search members by name, at least one must remain).
- For a Slack project with `edited_on_site` true, show: "Edited on the site. Changes in Slack no longer update this project."
- Delete asks for confirmation, removes the files under `posts/<id>/` from storage, then deletes the post row.
- If the project does not exist, show a short message and a link to `projects.html`.

### create.html

One screen, no steps.

- Fields: title (required, at most 120 characters), text (required), images (optional, up to 10, JPG, PNG, WebP, or GIF, each at most 10 MB), video links (optional), category (default Misc), keywords (optional), and co-authors (optional; the signed-in member is always an author).
- Resize images in the browser to at most 2000 pixels on the long side before upload. Show previews with a remove button. The file input uses `accept="image/*"` so phones offer the camera roll and camera.
- On submit:
  1. Make `id = crypto.randomUUID()`.
  2. Insert the `posts` row with that ID, `source: 'site'`, and `created_by` set to the member's ID.
  3. Insert the `post_authors` rows.
  4. Upload each image to `posts/<id>/<index>-<random>.<ext>` and insert its `post_images` row.
  5. Go to `project.html?id=<id>`.
- Disable the submit button while saving and show progress. If an image fails, keep the project, open it, and show a banner naming the failed image, which can be added again in edit mode.

### creators.html

- Load all members in one query and filter in the browser.
- Each card in the grid shows an initials avatar, the name, the class, the major, a Current or Alumni badge, and up to four interest chips. There are no photos in version 1.
- Controls: a search box (name, uniqname, major, interests), a status filter (All, Current, Alumni), a major dropdown, a class year dropdown, and a sort (name, or class year with the newest first as the default).
- Clicking a card opens a `<dialog>` and sets `?m=<uniqname>` in the URL. Loading a URL with `m` opens the same dialog.
- The dialog shows the name, class, major, status, bio, all interests, the contact info (email, phone, and an Instagram link built from the handle), the person's 10 most recent projects, and a See all projects link to `projects.html?author=<member id>`.
- On the signed-in member's own card the dialog has an Edit my card button. The form covers name, major, bio (at most 500 characters), interests (comma separated, at most 10), phone, and Instagram handle (remove a leading @). The core team changes grad date and alumni status.
- The public LinkedIn and public email fields exist in the database but have no place on the page in version 1.

### shareout.html

- A dropdown lists `sandbox_sessions`, newest first, by label or date. The default is the most recent session whose `starts_at` is in the past.
- The window is every post with `posted_at` between `starts_at` and `ends_at` (or now, if `ends_at` is empty), oldest first, which is the order people posted.
- It shows one project at a time, large: the title, authors, images, text, and videos. Previous and Next buttons, the left and right arrow keys, and swiping move between projects, and a counter reads "3 of 12".
- A Present button hides the header and all controls except Previous and Next. Escape leaves presentation mode.
- While the page is visible, check for new posts in the window every 30 seconds and add them to the end without moving the current project. A Refresh button does the same on demand.
- If no sessions exist, show "No sandbox sessions yet. The core team adds them in Supabase." and two date-time inputs for a custom window.

## Build order and acceptance criteria

Build in this order. Each step is finished only when its "Done when" column is true.

| Step | Build | Done when |
| --- | --- | --- |
| 1. Database | Supabase project, `0001_init.sql`, Google provider, and `supabase/tests/policies.sql` | Every policy check below passes. |
| 2. Sign-in | `login.html`, `auth.js`, `config.js`, `supabase.js`, the shared header, and `portal.css` | A signed-out visit to any page redirects to `login.html`. A Google account that is not on the roster is signed out with the not-a-member message. A rostered account lands on `projects.html`. |
| 3. Creators | `creators.html` and the edit-my-card form | Cards load and every filter works. A URL with `?m=<uniqname>` opens that person's dialog. A member can edit their own card, and cannot edit another card or change `is_admin`. |
| 4. Projects | `create.html`, `project.html`, `projects.html` | At 375 pixels wide, a member creates a project with three images and sees it at the top of the feed. Search finds it by a word in its text. The author can edit and delete it. A non-author sees no Edit button, and the database refuses their update. |
| 5. Slack events | `slack-events`, the shared import code, tests, deploy, and the Slack app | A post with two images in #show\_n\_tell appears under the right author within a minute. Sending the same event twice makes one project. A Slack edit updates the site copy, but not after an edit on the site. A Slack delete leaves the project. A message from an unknown Slack user is logged as `unmatched`. A wrong signature returns 401. |
| 6. Backfill | `slack-backfill` and its `curl` loop in `docs/SETUP.md` | Running it twice imports each message once. Old posts appear with their original dates. |
| 7. Share-out | `shareout.html` | With a session row covering today, the view lists that day's posts oldest first and moves by button, arrow key, and swipe. A post made while the page is open appears within 30 seconds. |
| 8. Finish | `docs/SETUP.md`, a phone-width pass, a keyboard pass, and a link on the home page | `index.html` gets one link, "Member portal," to `login.html`. Someone new can deploy everything from `docs/SETUP.md`. |

### Policy checks for step 1

Write these as SQL in `supabase/tests/policies.sql`, setting the role and `request.jwt.claims` for each case.

- With no sign-in, every table returns zero rows and every write fails.
- A signed-in Google account with no `members` row reads nothing.
- A member reads all members, posts, authors, images, and sandbox sessions.
- A member can change their own name. They cannot change their own `is_admin`, `email`, or `slack_user_id`, and cannot update another member.
- A member cannot insert a post with `visibility = 'public'`, `source = 'slack'`, or someone else's `created_by`.
- A member cannot update or delete a post they did not author, and cannot change `visibility` or `edited_on_site` on their own.
- A member cannot upload to or delete from another post's folder in the `post-images` bucket.

### Done for every step

- No secrets are in the repo. `git grep` for `service_role` and `xoxb-` finds nothing.
- No `innerHTML` is used with user-written text.
- Every new page works at 375 pixels wide and shows loading, empty, and error states.

## Not in version 1, and assumptions to confirm

Version 1 leaves out the following. Do not build any of it.

- Public pages, and any policy for `visibility = 'public'`.
- AI titles, categories, or keywords.
- Custom card designs and their approval. The columns exist but stay unused.
- An admin dashboard. The core team uses the Supabase table editor.
- Co-authors taken from @mentions in Slack.
- Thread replies in Slack imported as project updates.
- Video upload. Videos are links.
- Comments, reactions, and notifications.
- Image thumbnails, which need paid image transformations or a resizing step.
- Public LinkedIn and public email on cards. The columns exist but no page uses them.

### Assumptions to confirm before building

| Assumption | If it is wrong |
| --- | --- |
| The files in this repo are what shiftcreator.space serves, from a static host such as GitHub Pages or Netlify. | If the live site is hosted on Webflow, deploy the portal files to a separate static host, such as a subdomain. The code does not change. |
| Links between portal pages use `.html` names, and short URLs such as `/login` are a host setting. | Add rewrite rules on the host. `project.html` already reads the ID from the query string or the last path segment. |
| #show\_n\_tell is a public channel, and the channel ID and workspace URL are available. | For a private channel, use the `groups` scope and event named in the Slack bot section. |
| The roster has each person's Google email, uniqname, graduation date, major, and Slack member ID, including the first alumni. | Those people cannot sign in or have their Slack posts matched until their rows exist. |
| Slack's plan limits how far back history can be read. | Backfill imports only what the plan allows. Older posts need a Slack export, which this spec does not cover. |
| The core team enters sandbox meeting times by hand in the `sandbox_sessions` table. | The share-out view falls back to its custom date-time inputs. |
