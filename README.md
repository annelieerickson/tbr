# My to-be-read

A small reading-journal app for your TBR list. It runs entirely in the browser and can be hosted for free on GitHub Pages.

- Type a title and pick the match: the author, page count, a short summary, the cover and genres fill in from Open Library (with Google Books as a backup for summaries). You can edit everything before saving.
- Mark books as Up next, Reading, Someday or Finished, tick off the ones you own a physical copy of, tag them by genre, then search, filter and sort.
- Each book shows its average reader rating from Open Library (you can change it), and you can sort by highest rated.
- **Pick for me** chooses a random book from Up next (or from Someday if Up next is empty).
- Your list saves in the browser automatically. You can also sync it across devices through a secret GitHub gist.
- Export and import a JSON backup at any time.

## Put it on GitHub Pages

1. Create a new repository on GitHub, for example `tbr`.
2. Upload these files to the top level of the repository: `index.html`, `style.css`, `app.js`, `sw.js`, `manifest.json`, `icon.svg` and this README.
   - On the web: **Add file → Upload files**, drag them in, then **Commit changes**.
   - Or with git:
     ```
     git init
     git add .
     git commit -m "TBR app"
     git branch -M main
     git remote add origin https://github.com/YOUR-USERNAME/tbr.git
     git push -u origin main
     ```
3. In the repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/ (root)`, then **Save**.
4. After a minute or so, your app is live at `https://YOUR-USERNAME.github.io/tbr/`.

The repository can be public. Your book list is not stored in it.

## Turn on sync across devices

1. Open the app and click the **Local only** button in the top right.
2. Click **Create a GitHub token**. GitHub opens with the **gist** scope already ticked. Choose an expiration (or "No expiration"), then click **Generate token** and copy it.
3. Paste the token into the app and click **Connect**. The app creates a secret gist called `tbr-books.json` and copies your list into it.
4. On your other devices, open the same URL and paste the same token (or make a second one). The app finds the existing gist and merges your lists.

After that, changes sync on their own a second after you make them, and again whenever you come back to the app.

**About the token:** it's kept only in that browser's local storage and sent only to GitHub. Because it has just the gist scope, it can read and write your gists but nothing else in your account. Don't use the app on a shared computer with sync on. If a token is ever exposed, delete it at https://github.com/settings/tokens and make a new one.

A "secret" gist isn't listed publicly, but anyone with its exact link can read it. Don't put anything private in your book notes.

## Install it on your phone

Open the site in your phone's browser and choose **Add to Home Screen** (Safari: Share menu; Chrome: ⋮ menu). It then opens like an app and works offline using the last copy of your list.

## Run it locally

Any static file server works, for example:

```
python -m http.server 8000
```

Then open http://localhost:8000.
