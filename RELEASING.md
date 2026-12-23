# Releasing

For maintainers. `main` accepts only pull requests with passing checks, so every change reaches it through a branch.

## Once per clone

```sh
npm ci
git config core.hooksPath tools/githooks
python3 -m venv .venv && .venv/bin/pip install "jupytext==1.19.4"
```

The second line turns on the pre-push hook. It stops a push when any new commit contains private files, local machine paths, email addresses, or keys. If it stops you, remove the material from the commit itself: a later commit that deletes it still publishes it.

## 1. Prepare

1. Start with a clean `git status` on an up-to-date `main`.
2. Make the change, with tests, and add a line to `CHANGELOG.md`.
3. To publish to the Marketplace, set the new version. Use `patch` for fixes and `minor` for features. A published version number cannot be reused.

   ```sh
   npm version patch --no-git-tag-version
   ```

## 2. Check

```sh
npm test
npm run typecheck
npm run test:integration
npm run check:public
.venv/bin/python tools/crosscheck/crosscheck.py
```

`check:public` also confirms that the package will contain only the extension bundle, icon, manifest, readme, changelog, and license. The last command compares the results with jupytext and is needed only when the text formats changed.

Try the real package before a release:

```sh
npx @vscode/vsce@3 package --no-dependencies
code --install-extension vscode-text-as-notebook-<version>.vsix
```

Open a `# %%` file as a notebook, edit and run a cell, save, and confirm that the file is still plain text.

## 3. Merge

```sh
git push origin HEAD:refs/heads/release/<version>
```

Open a pull request into `main`, wait for the checks, and merge it with a merge commit. Then run `git pull --ff-only`.

## 4. Publish

Build the package again from the merged `main`:

```sh
npm ci
npm run check:public
npx @vscode/vsce@3 package --no-dependencies
```

Upload the `.vsix` file on the [Marketplace publisher page](https://marketplace.visualstudio.com/manage/publishers/martinsoderstrom), or run `npx @vscode/vsce@3 publish --no-dependencies`. When the new version is live, tag the commit and push the tag:

```sh
git tag v<version>
git push origin v<version>
```
