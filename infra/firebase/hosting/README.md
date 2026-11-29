# Firebase Hosting public folder (intentionally empty)

Firebase Hosting is optional for GovNavAI. When it is used, `firebase.json` rewrites
every path (`**`) to the `govnav-web` Cloud Run service in `asia-south1`, so this
folder serves nothing itself. It exists only because Hosting requires a `public`
directory. `README.md` and dotfiles are listed in `hosting.ignore`, so they are never
uploaded.

Deploy it with `firebase deploy --only hosting --project <PROJECT_ID>` after
`scripts/deploy/deploy.sh` has created the `govnav-web` service. See `docs/DEPLOY.md`.
