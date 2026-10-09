# CoreMetrics update requirements

- For every user-visible app update, increment the version in `package.json` and the matching root versions in `package-lock.json`. Use a patch increment unless the change requires a larger release.
- The footer displays `ver` using `__APP_VERSION__` from the package version. Verify the displayed version in the built app after updating it.
- Tell the user the exact resulting version number and distinguish local changes from changes verified on the published site.
