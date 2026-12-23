# TWA Blog Admin: staff guide

For TWA staff who write, review and publish Journal articles at **https://twachennai.org/journal-desk/**
(the page is unlisted and not indexed by search engines).

## Signing in

- Sign in with your work email and password. Your first password is a **one-time password** from
  an admin; you must choose your own (12+ characters) straight away. A few unrelated words work well.
- Forgot it? Ask an admin to reset it: you get a new one-time password.
- Five wrong passwords lock the account for 15 minutes.
- Sign-ins last 12 hours, and closing the browser tab signs you out. Use **Sign out** on shared computers.
- Changing your password signs out your other sessions.

## Roles

| Role | Can |
|---|---|
| Editor | write and edit drafts, upload images, preview, approve or request changes, choose the featured story, see activity |
| Publisher | everything an editor can, plus publish and unpublish, and see connections (agents, BillBase) |
| Admin | everything a publisher can, plus add people, change roles, reset passwords, disable accounts |

Admins cannot remove their own admin role or disable themselves, so the site always keeps one admin.
Every change records who made it.

## Writing an article

1. **Articles → New article**, pick a layout:
   *Community story* (people and community), *Awareness guide* (health information: always
   reviewed), *Event journal* (event write-ups).
2. Fill **Basics** (title, summary, topics), **Presentation** (colour palette, hero style, hero
   image), **Content** (add blocks: paragraphs, headings, quotes, images, galleries, FAQs,
   checklists, quizzes, timelines, figures, call to action), **Byline and sources**, **Search and
   sharing** (search title and description, with a preview of the Google result), and **Notes for
   reviewers**.
3. **Save draft.** Each save is a new revision; nothing is public yet.
4. Mark anything with health or medical information as such. It then needs a reviewer, and its
   sources should be listed.

Text formatting: `**bold**`, `*italic*` and `[link text](https://…)`. Line breaks are kept.

## Images

**Media** holds uploaded images (JPEG, PNG or WebP, up to 5 MB). Location and camera details are
removed on upload. Use only photos TWA has consent to publish. Every image needs **alt text**
describing it for people who cannot see it, unless it is purely decorative. Resize large photos to
about 2000 pixels wide before uploading; they load faster.

## Preview, review and publish

Open an article: the **Preview, review & publish** tab shows its status and what still blocks
publishing.

- **Preview revision N** opens a private link (it expires and is never indexed).
- **Approve revision N** or **Request changes** (with notes). Articles drafted by an agent (Muse,
  Claude…) and all health content need a named reviewer's approval of that exact revision.
- **Publish revision N** (publishers). **Unpublish** takes it offline; readers then get "gone".
- Editing a published article creates a new draft revision: **readers keep seeing the published
  revision** until a publisher publishes the new one.

**History** lists every revision with who saved it, the reviews, and the article's activity. **Restore**
copies an old revision into a new draft revision (nothing is deleted).

If someone else (a colleague, an agent or the BillBase portal) saved a newer revision while you were
editing, saving tells you so and keeps your text: choose **Discard mine and load the latest** or
**Save my version as the newest**.

## Team, connections and activity

- **Team** (admins): add a person (they get a one-time password, shown once; copy it and send it
  privately), change roles, reset passwords, disable accounts.
- **Connections** (publishers): the agents and the BillBase Blog Portal that hold credentials for
  this site, and when each last called. Credentials are issued on the server (see `DEPLOYMENT.md`).
- **Activity**: who signed in, uploaded, saved, reviewed, published or changed accounts, and when.
